import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { McpServer } from '@modelcontextprotocol/server';
import { createSession, loadSession, saveSession } from '../src/sessionStore.ts';
import { selectStandards } from '../src/standardsCatalog.ts';
import * as z from 'zod/v4';
import { coverageReportInputSchema, submitCoverageReport } from '../src/coverageReport.ts';
import type { PlanBehavior } from '../src/sessionSchema.ts';

type ReportInput = z.input<typeof coverageReportInputSchema>;
import { suggestAdditionalTests, validateEditedPlan } from '../src/plan.ts';
import { registerSuggestAdditionalTestsTool } from '../src/tools/suggestAdditionalTests.ts';
import { registerApprovePlanTool } from '../src/tools/approvePlan.ts';
import { approves, keepsLooking, stops, rejects, dismissed, questions, registeredTool, view, type SessionAction } from './helpers.ts';

/** Calls suggestAdditionalTests with the human choosing stop; narrows the result to the compiled-plan branch. */
async function compile(root: string, identifier: string) {
  const result = await suggestAdditionalTests(root, { identifier }, stops());
  if ('planCompiled' in result) throw new Error('Expected a compiled plan.');
  return result;
}

async function withSession(action: SessionAction) {
  const root = await mkdtemp(join(tmpdir(), 'mcp-plan-'));
  try {
    await mkdir(join(root, 'test'));
    await writeFile(join(root, 'test', 'cart_test.dart'), "test('old cap', () {});\ntest('ordinary', () {});\n");
    const { identifier } = await createSession(root, { title: 'Cart', requirements: 'Change the cart limit.', targetPath: 'lib/cart.dart' });
    const session = await loadSession(root, identifier);
    session.state.phase = 'propose';
    session.state.configuration = { status: 'resolved', guarantees: 'full' };
    session.state.mode = 'alter';
    session.state.relatedTests = [{ filePath: 'test/cart_test.dart', testNames: ['old cap', 'ordinary'] }];
    session.state.relatedTestFiles = ['test/cart_test.dart'];
    session.state.tags = ['number'];
    session.state.standardsRequested = true;
    await saveSession(root, identifier, session);
    await action(root, identifier);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const proposal = (name: string) => ({ name, input: 'a number', expectedOutcome: 'bounded result' });

async function report(root: string, identifier: string) {
  const standards: ReportInput['standards'] = selectStandards(['number']).standards.map(({ id }) => ({ id, status: 'not-applicable' as const, reason: 'Not relevant to this target.' }));
  standards[0] = { id: standards[0]!.id, status: 'missing', proposedTests: [proposal('new edge')] };
  standards[1] = { id: standards[1]!.id, status: 'covered', existingTests: [{ filePath: 'test/cart_test.dart', name: 'ordinary' }] };
  const result = await submitCoverageReport(root, {
    identifier, standards, requirementTests: [proposal('new requirement')],
    impact: [
      { test: { filePath: 'test/cart_test.dart', name: 'old cap' }, status: 'needs-modification', reason: 'Old threshold changed.', requirementReference: 'cart limit' },
      { test: { filePath: 'test/cart_test.dart', name: 'ordinary' }, status: 'unaffected', reason: 'Ordinary case is unchanged.' },
    ],
  });
  assert.equal(result.accepted, true);
}

test('compiles only accepted gaps, requirement tests, and modifications with an approval view', async () => {
  await withSession(async (root: string, identifier: string) => {
    await report(root, identifier);
    const result = await compile(root, identifier);
    assert.equal(result.currentPhase, 'approval');
    assert.deepEqual(result.approvalView.behaviors.map(({ kind, source }) => [kind, source.type]), [
      ['add', 'standard'], ['add', 'requirement'], ['modify', 'impact'],
    ]);
    assert.deepEqual(result.approvalView.behaviors.map(({ id, filePath }) => [id, filePath]), [
      ['b1', 'test/cart_test.dart'], ['b2', 'test/cart_test.dart'], ['b3', 'test/cart_test.dart'],
    ]);
    assert.equal(result.approvalView.behaviors.every((behavior) => !('filePath' in behavior.test)), true);
    assert.deepEqual(result.approvalView.tags, ['number']);
    assert.equal(result.approvalView.evidence[0]?.existingTests?.[0]?.name, 'ordinary');
    assert.ok(result.approvalView.waivers.length);
    assert.equal(result.approvalView.impact.length, 2);
    const saved = await loadSession(root, identifier);
    assert.deepEqual(saved.state.draftPlan, result.approvalView.behaviors);
    assert.equal(saved.state.planLocked, false);
    await assert.rejects(suggestAdditionalTests(root, { identifier }, stops()), /only allowed in propose.*approval/);
  });
});

test('requires accepted report and registered handler gives phase guidance', async () => {
  await withSession(async (root: string, identifier: string) => {
    await assert.rejects(suggestAdditionalTests(root, { identifier }, stops()), /No accepted coverage report/);
    const server = new McpServer({ name: 'plan-test', version: '1.0.0' });
    registerSuggestAdditionalTestsTool(server, root);
    const handler = registeredTool(server, 'suggest_additional_tests').handler;
    const response = await handler({ identifier });
    assert.equal(response.isError, true);
    assert.match(response.content[0].text, /submit_coverage_report/);
  });
});

test('edited plan may change details and order but must retain required gap and impact behaviors', async () => {
  await withSession(async (root: string, identifier: string) => {
    await report(root, identifier);
    const { approvalView } = await compile(root, identifier);
    const session = await loadSession(root, identifier);
    const validate = (plan: PlanBehavior[]) => validateEditedPlan(session.state.coverageReport, plan, session.state.relatedTests ?? [], session.state.tags, false, session.snapshots);
    // edited[0] is the requirement add behavior (b2).
    const edited = [
      { ...approvalView.behaviors[1], test: proposal('human revised requirement') },
      approvalView.behaviors[2],
      approvalView.behaviors[0],
    ];
    assert.deepEqual(validate(edited), []);
    assert.deepEqual(validate(edited.slice(0, 2)), ['Standard "happy-typical" still needs 1 proposed test(s) in the approved plan.']);
    assert.match(validate(edited.slice(0, 1)).join(' '), /needs exactly one modify behavior/);
    assert.match(validate([...edited, edited[0]]).join(' '), /already used/);
    assert.match(validate([{ ...(edited[0] as Extract<PlanBehavior, { kind: 'add' }>), source: { type: 'standard', id: 'unknown' } }, ...edited.slice(1)]).join(' '), /outside the accepted checklist/);
  });
});

test('approval is collected by elicitation: no channel, dismissal or an invalid plan changes nothing; approval locks the plan', async () => {
  await withSession(async (root: string, identifier: string) => {
    await report(root, identifier);
    await suggestAdditionalTests(root, { identifier }, stops());
    const server = new McpServer({ name: 'plan-test', version: '1.0.0' });
    registerApprovePlanTool(server, root);
    const handler = registeredTool(server, 'approve_plan').handler;
    assert.equal(registeredTool(server, 'approve_plan').inputSchema.safeParse({ identifier, decision: 'approve' }).success, true, 'unknown keys are ignored, never trusted');
    const asked = questions(await handler({ identifier, decision: 'approve' }));
    assert.match(asked[0].message, /Approve or reject this test plan/);
    assert.equal((await loadSession(root, identifier)).state.phase, 'approval', 'an unanswered question records nothing');
    const cancelled = await handler({ identifier }, dismissed());
    assert.equal(cancelled.isError, true);
    assert.match(cancelled.content[0].text, /did not give a decision/);
    assert.equal((await loadSession(root, identifier)).state.phase, 'approval');
    const tampered = await loadSession(root, identifier);
    const original = tampered.state.draftPlan;
    tampered.state.draftPlan = original.slice(0, 1);
    await saveSession(root, identifier, tampered);
    const invalid = await handler({ identifier }, approves());
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /still needs|does not satisfy/);
    assert.equal((await loadSession(root, identifier)).state.planLocked, false);
    tampered.state.draftPlan = original;
    await saveSession(root, identifier, tampered);
    const approved = JSON.parse((await handler({ identifier }, approves())).content[0].text);
    assert.equal(approved.currentPhase, 'ready');
    assert.equal(approved.planLocked, true);
    assert.deepEqual(approved.behaviors.map((item: { status: string }) => item.status), ['pending', 'pending', 'pending']);
    assert.deepEqual((await loadSession(root, identifier)).state.behaviors.map((item) => item.id), ['b1', 'b2', 'b3']);
    assert.match((await loadSession(root, identifier)).snapshots['test/cart_test.dart'] ?? '', /old cap/);
    const repeated = await handler({ identifier }, approves());
    assert.equal(repeated.isError, true);
    assert.match(repeated.content[0].text, /only allowed in approval/);
  });
});

test('human rejection returns to propose and requires a fresh report', async () => {
  await withSession(async (root: string, identifier: string) => {
    await report(root, identifier);
    await suggestAdditionalTests(root, { identifier }, stops());
    const server = new McpServer({ name: 'plan-test', version: '1.0.0' });
    registerApprovePlanTool(server, root);
    const result = JSON.parse((await registeredTool(server, 'approve_plan').handler({ identifier }, rejects('Cover the cap boundary.'))).content[0].text);
    assert.equal(result.currentPhase, 'propose');
    assert.equal(result.comment, 'Cover the cap boundary.');
    assert.equal(result.planLocked, false);
    const saved = await loadSession(root, identifier);
    assert.equal(saved.state.coverageReport, null);
    assert.deepEqual(saved.state.draftPlan, []);
    assert.match(saved.summary.nextStep, /submit_coverage_report/);
  });
});

test('approval records an absent bound file before any test write', async () => {
  await withSession(async (root: string, identifier: string) => {
    await report(root, identifier);
    await suggestAdditionalTests(root, { identifier }, stops());
    const draft = await loadSession(root, identifier);
    draft.state.draftPlan[0] = { ...draft.state.draftPlan[0], filePath: 'test/new_test.dart' };
    await saveSession(root, identifier, draft);
    const server = new McpServer({ name: 'plan-test', version: '1.0.0' });
    registerApprovePlanTool(server, root);
    const response = await registeredTool(server, 'approve_plan').handler({ identifier }, approves());
    assert.equal(response.isError, undefined, JSON.stringify(response));
    const saved = await loadSession(root, identifier);
    assert.equal(saved.snapshots['test/new_test.dart'], null);
    assert.equal(saved.state.behaviors[0].filePath, 'test/new_test.dart');
    assert.deepEqual(saved.state.draftPlan, []);
  });
});

test('a guard test is carried into the draft plan and marked in the approval question', async () => {
  await withSession(async (root: string, identifier: string) => {
    const standards: ReportInput['standards'] = selectStandards(['number']).standards.map(({ id }) => ({ id, status: 'not-applicable' as const, reason: 'Not relevant to this target.' }));
    const accepted = await submitCoverageReport(root, {
      identifier, standards, requirementTests: [{ ...proposal('threshold uses subtotal'), guard: { reason: 'Protects R6.' } }],
      impact: [
        { test: { filePath: 'test/cart_test.dart', name: 'old cap' }, status: 'unaffected', reason: 'Unchanged.' },
        { test: { filePath: 'test/cart_test.dart', name: 'ordinary' }, status: 'unaffected', reason: 'Unchanged.' },
      ],
    });
    assert.equal(accepted.accepted, true);
    await suggestAdditionalTests(root, { identifier }, stops());
    assert.deepEqual(view((await loadSession(root, identifier)).state.draftPlan[0]).guard, { reason: 'Protects R6.' });
    const server = new McpServer({ name: 'plan-test', version: '1.0.0' });
    registerApprovePlanTool(server, root);
    const asked = questions(await registeredTool(server, 'approve_plan').handler({ identifier }));
    assert.match(asked[0]!.message, /threshold uses subtotal \[guard: Protects R6\.\]/);
    const approved = JSON.parse((await registeredTool(server, 'approve_plan').handler({ identifier }, approves())).content[0]!.text);
    assert.deepEqual(approved.behaviors[0].guard, { reason: 'Protects R6.' });
  });
});

test('suggest_additional_tests asks the human first and records nothing until they answer', async () => {
  await withSession(async (root: string, identifier: string) => {
    await report(root, identifier);
    const server = new McpServer({ name: 'plan-test', version: '1.0.0' });
    registerSuggestAdditionalTestsTool(server, root);
    const handler = registeredTool(server, 'suggest_additional_tests').handler;
    const asked = questions(await handler({ identifier }));
    assert.equal(asked.length, 1);
    assert.match(asked[0]!.message, /Stop here, or should the AI keep looking.*new edge/s);
    const session = await loadSession(root, identifier);
    assert.equal(session.state.phase, 'propose');
    assert.notEqual(session.state.coverageReport, null);
  });
});

test('stop compiles the plan; keep-looking clears the report, stays in propose and returns the human comment', async () => {
  await withSession(async (root: string, identifier: string) => {
    await report(root, identifier);
    const server = new McpServer({ name: 'plan-test', version: '1.0.0' });
    registerSuggestAdditionalTestsTool(server, root);
    const handler = registeredTool(server, 'suggest_additional_tests').handler;
    const more = JSON.parse((await handler({ identifier }, keepsLooking('Add a negative-quantity case.'))).content[0]!.text);
    assert.equal(more.planCompiled, false);
    assert.equal(more.humanComment, 'Add a negative-quantity case.');
    assert.equal(more.currentPhase, 'propose');
    assert.match(more.guidance, /resubmit the coverage report/);
    const kept = await loadSession(root, identifier);
    assert.equal(kept.state.coverageReport, null);
    assert.deepEqual(kept.state.draftPlan, []);
    await assert.rejects(suggestAdditionalTests(root, { identifier }, stops()), /No accepted coverage report/);
    await report(root, identifier);
    const stopped = JSON.parse((await handler({ identifier }, stops())).content[0]!.text);
    assert.equal(stopped.currentPhase, 'approval');
    assert.equal(stopped.approvalView.behaviors.length, 3);
  });
});

test('keep-looking without a comment, decline and cancel record nothing', async () => {
  await withSession(async (root: string, identifier: string) => {
    await report(root, identifier);
    const server = new McpServer({ name: 'plan-test', version: '1.0.0' });
    registerSuggestAdditionalTestsTool(server, root);
    const handler = registeredTool(server, 'suggest_additional_tests').handler;
    for (const [answer, message] of [[keepsLooking(), /without saying what is missing/], [dismissed(), /did not give a decision/]] as const) {
      const result = await handler({ identifier }, answer);
      assert.equal(result.isError, true);
      assert.match(result.content[0]!.text, message);
      const session = await loadSession(root, identifier);
      assert.equal(session.state.phase, 'propose');
      assert.notEqual(session.state.coverageReport, null);
    }
  });
});
