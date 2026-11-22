import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { McpServer } from '@modelcontextprotocol/server';
import { createSession, loadSession, saveSession } from '../src/sessionStore.ts';
import { amendPlan, unapprovedImpacts } from '../src/amendPlan.ts';
import { startCycle } from '../src/cycle/start.ts';
import { registerApprovePlanTool } from '../src/tools/approvePlan.ts';
import { registerAmendPlanTool } from '../src/tools/amendPlan.ts';
import { approves, rejects, confirms, declines, unsupported, registeredTool, view, type SessionAction } from './helpers.ts';
import type { ReferenceImpact } from '../src/sessionSchema.ts';

const oldSource = "test('old value', () => {});\n";
const repair = { kind: 'repair' as const, filePath: 'test/old_test.dart', test: { name: 'old value' }, reason: 'Old expectation is obsolete.', requirementReference: 'Value is now two.' };

test('only approved pending failures are exempt during another repair', () => {
  const impacts: ReferenceImpact[] = [
    { filePath: 'test/old_test.dart', name: 'old value', reason: 'approved failure', status: 'failed', previouslyPassed: true },
    { filePath: 'test/new_test.dart', name: 'new failure', reason: 'unapproved failure', status: 'failed', previouslyPassed: true },
    { filePath: 'test/old_test.dart', name: 'old value', reason: 'approved test disappeared', status: 'missing', previouslyPassed: true },
  ];
  assert.deepEqual(unapprovedImpacts(impacts, [repair]), ['unapproved failure', 'approved test disappeared']);
});

async function withAmendment(action: SessionAction, guarantees: 'full' | 'reduced' = 'full') {
  const root = await mkdtemp(join(tmpdir(), 'mcp-amend-'));
  try {
    await mkdir(join(root, 'lib'));
    await mkdir(join(root, 'test'));
    await writeFile(join(root, 'lib', 'value.dart'), 'int value() => 2;\n');
    await writeFile(join(root, 'test', 'old_test.dart'), oldSource);
    const { identifier } = await createSession(root, { title: 'Value', requirements: 'Value is now two.', targetPath: 'lib/value.dart' });
    const session = await loadSession(root, identifier);
    session.state.phase = 'green';
    session.state.configuration = { status: 'resolved', guarantees, testDirectory: 'test', testFileSuffix: '.test.dart' };
    session.state.planLocked = true;
    session.state.behaviors = [{ ...{ id: 'b1', kind: 'add', filePath: 'test/new_test.dart', source: { type: 'requirement' }, test: { name: 'new value', input: 'value()', expectedOutcome: '2' } }, status: 'active' }];
    session.state.activeBehaviorId = 'b1';
    session.state.postRedSnapshots = { 'test/old_test.dart': oldSource, 'test/new_test.dart': 'new test\n' };
    session.state.writtenThisCycle = true;
    session.state.relatedTestFiles = ['test/old_test.dart'];
    session.state.relatedTests = [{ filePath: 'test/old_test.dart', testNames: ['old value'] }];
    session.state.reference = { framework: guarantees === 'full' ? 'dart' : 'generic', guarantees, exitCode: 0, timedOut: false, durationMs: 0, tests: [{ filePath: 'test/old_test.dart', name: 'old value', status: 'passed' }], errors: [], warnings: [] };
    session.state.baseline = session.state.reference;
    session.state.latestImpacts = [{ filePath: 'test/old_test.dart', name: 'old value', status: 'failed', reason: 'old value: previously passed, now failed', previouslyPassed: true }];
    session.snapshots['test/old_test.dart'] = oldSource;
    session.snapshots['test/new_test.dart'] = 'new test\n';
    await saveSession(root, identifier, session);
    await action(root, identifier);
  } finally { await rm(root, { recursive: true, force: true }); }
}

test('amendment needs the human to confirm by elicitation and preserves state on invalid evidence or refusal', async () => {
  await withAmendment(async (root: string, identifier: string) => {
    await assert.rejects(amendPlan(root, { identifier, behaviors: [repair] }), /elicitation/);
    await assert.rejects(amendPlan(root, { identifier, behaviors: [repair] }, unsupported()), /elicitation/);
    const refused = view(await amendPlan(root, { identifier, behaviors: [repair] }, declines()));
    assert.equal(refused.accepted, false);
    assert.equal(refused.humanConfirmed, false);
    assert.equal((await loadSession(root, identifier)).state.phase, 'green');
    const invalid = view(await amendPlan(root, { identifier, behaviors: [{ ...repair, test: { name: 'other' } }] }, confirms()));
    assert.equal(invalid.accepted, false);
    assert.match(invalid.corrections.join(' '), /latest impact check/);
    assert.equal((await loadSession(root, identifier)).state.phase, 'green');
  });
});

test('approval locks appended repair, preserves approved behavior, and suspends active cycle', async () => {
  await withAmendment(async (root: string, identifier: string) => {
    const server = new McpServer({ name: 'amend-test', version: '1.0.0' });
    registerAmendPlanTool(server, root);
    registerApprovePlanTool(server, root);
    const submit = JSON.parse((await registeredTool(server, 'amend_plan').handler({ identifier, behaviors: [repair] }, confirms())).content[0].text);
    assert.equal(submit.currentPhase, 'approval');
    const noChannel = await registeredTool(server, 'approve_plan').handler({ identifier });
    assert.equal(noChannel.isError, true);
    const original = (await loadSession(root, identifier)).state.behaviors[0];
    const approved = JSON.parse((await registeredTool(server, 'approve_plan').handler({ identifier }, approves())).content[0].text);
    assert.equal(approved.currentPhase, 'ready');
    assert.deepEqual(approved.behaviors.map((item: { id: string; status: string }) => [item.id, item.status]), [['b1', 'suspended'], ['b2', 'pending']]);
    const saved = await loadSession(root, identifier);
    assert.deepEqual({ ...saved.state.behaviors[0], status: original.status }, original);
    assert.equal(saved.snapshots['test/old_test.dart'], oldSource);
    await assert.rejects(startCycle(root, { identifier, behaviorId: 'b1' }), /must finish its approved repair/);
  });
});

test('rejecting an amendment restores the interrupted phase and existing plan', async () => {
  await withAmendment(async (root: string, identifier: string) => {
    await amendPlan(root, { identifier, behaviors: [repair] }, confirms());
    const server = new McpServer({ name: 'amend-test', version: '1.0.0' });
    registerApprovePlanTool(server, root);
    const response = JSON.parse((await registeredTool(server, 'approve_plan').handler({ identifier }, rejects('Not obsolete.'))).content[0].text);
    assert.equal(response.currentPhase, 'green');
    assert.equal(response.comment, 'Not obsolete.');
    const saved = await loadSession(root, identifier);
    assert.equal(saved.state.activeBehaviorId, 'b1');
    assert.equal(saved.state.behaviors[0].status, 'active');
    assert.equal(saved.state.behaviors.length, 1);
    assert.equal(saved.state.amendment, null);
  });
});

test('Generic mode cannot approve a Path B repair without structured evidence', async () => {
  await withAmendment(async (root: string, identifier: string) => {
    const result = view(await amendPlan(root, { identifier, behaviors: [repair] }, confirms()));
    assert.equal(result.accepted, false);
    assert.match(result.corrections.join(' '), /Full adapter/);
  }, 'reduced');
});

test('repair rejects skipped and new failures as inadequate evidence', async () => {
  await withAmendment(async (root: string, identifier: string) => {
    const session = await loadSession(root, identifier);
    session.state.latestImpacts = [
      { filePath: 'test/old_test.dart', name: 'old value', status: 'skipped', reason: 'now skipped', previouslyPassed: true },
      { filePath: 'test/other_test.dart', name: 'new failure', status: 'failed', reason: 'new failure', previouslyPassed: false },
    ];
    await saveSession(root, identifier, session);
    const skipped = view(await amendPlan(root, { identifier, behaviors: [repair] }, confirms()));
    assert.match(skipped.corrections.join(' '), /previously passing, now failing/);
    const fresh = view(await amendPlan(root, { identifier, behaviors: [{ ...repair, filePath: 'test/other_test.dart', test: { name: 'new failure' } }] }, confirms()));
    assert.match(fresh.corrections.join(' '), /previously passing, now failing/);
  });
});

test('repair refuses an unauthorized test edit before taking its Green snapshot', async () => {
  await withAmendment(async (root: string, identifier: string) => {
    await amendPlan(root, { identifier, behaviors: [repair] }, confirms());
    const server = new McpServer({ name: 'amend-test', version: '1.0.0' });
    registerApprovePlanTool(server, root);
    await registeredTool(server, 'approve_plan').handler({ identifier }, approves());
    await writeFile(join(root, 'test', 'old_test.dart'), `${oldSource}// unauthorized\n`);
    await assert.rejects(startCycle(root, { identifier, behaviorId: 'b2' }), /Protected test file changed before repair/);
    assert.equal((await loadSession(root, identifier)).state.phase, 'ready');
  });
});

test('ready amendment appends add and modify behaviors with stable IDs and an absent snapshot', async () => {
  await withAmendment(async (root: string, identifier: string) => {
    const session = await loadSession(root, identifier);
    session.state.phase = 'ready';
    session.state.activeBehaviorId = null;
    session.state.behaviors[0].status = 'pending';
    await saveSession(root, identifier, session);
    const result = view(await amendPlan(root, { identifier, behaviors: [
      { kind: 'add', filePath: 'test/extra_test.dart', test: { name: 'extra value', input: 'value()', expectedOutcome: '2' }, reason: 'Add another requirement case.', requirementReference: 'Value is now two.' },
      { kind: 'modify', filePath: 'test/old_test.dart', test: { name: 'old value' }, reason: 'Update an existing expectation.', requirementReference: 'Value is now two.' },
    ] }, confirms()));
    assert.equal(result.currentPhase, 'approval');
    const server = new McpServer({ name: 'amend-test', version: '1.0.0' });
    registerApprovePlanTool(server, root);
    const approved = JSON.parse((await registeredTool(server, 'approve_plan').handler({ identifier }, approves())).content[0].text);
    assert.equal(approved.currentPhase, 'ready');
    assert.deepEqual(approved.behaviors.map((item: { id: string }) => item.id), ['b1', 'b2', 'b3']);
    assert.equal((await loadSession(root, identifier)).snapshots['test/extra_test.dart'], null);
  });
});
