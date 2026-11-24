import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { McpServer } from '@modelcontextprotocol/server';
import { createSession, loadSession, saveSession } from '../src/sessionStore.ts';
import { selectStandards } from '../src/standardsCatalog.ts';
import * as z from 'zod/v4';
import { coverageReportInputSchema, submitCoverageReport } from '../src/coverageReport.ts';
import { registeredTool, view, type SessionAction } from './helpers.ts';

type ReportInput = z.input<typeof coverageReportInputSchema>;
import { registerSubmitCoverageReportTool } from '../src/tools/submitCoverageReport.ts';
import { registerGetApplicableStandardsTool } from '../src/tools/getApplicableStandards.ts';

const ref = (name: string) => ({ filePath: 'test/cart_test.dart', name });
const proposal = (name: string): ReportInput['requirementTests'][number] => ({ name, input: 'input', expectedOutcome: 'expected' });
const decisions = (tags: string[] = []): ReportInput['standards'] => selectStandards(tags).standards.map(({ id }) => ({ id, status: 'not-applicable' as const, reason: 'Not relevant to this target.' }));

async function withSession(action: SessionAction, { generic = false, mode = 'alter' as 'new' | 'alter' } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'mcp-coverage-'));
  try {
    const { identifier } = await createSession(root, { title: 'Cart', requirements: 'Change the cart limit.', targetPath: 'lib/cart.dart' });
    const session = await loadSession(root, identifier);
    session.state.phase = 'propose';
    session.state.configuration = { status: 'resolved', guarantees: generic ? 'reduced' : 'full' };
    session.state.mode = mode;
    session.state.relatedTests = mode === 'alter' ? [{ filePath: 'test/cart_test.dart', testNames: generic ? [] : ['cart accepts', 'cart rejects'] }] : [];
    session.state.relatedTestFiles = mode === 'alter' ? ['test/cart_test.dart'] : [];
    session.state.tags = [];
    session.state.standardsRequested = true;
    session.snapshots = mode === 'alter' ? { 'test/cart_test.dart': "test('cart accepts', () {}); test('cart rejects', () {});" } : {};
    await saveSession(root, identifier, session);
    await action(root, identifier);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function validReport(identifier: string): ReportInput {
  return {
    identifier,
    standards: decisions(),
    requirementTests: [proposal('new limit')],
    impact: [
      { test: ref('cart accepts'), status: 'unaffected', reason: 'The ordinary case remains valid.' },
      { test: ref('cart rejects'), status: 'needs-modification', reason: 'The old threshold changed.', requirementReference: 'cart limit' },
    ],
  };
}

test('accepts a complete Full report, persists it, and suggests plan compilation', async () => {
  await withSession(async (root: string, identifier: string) => {
    const input = validReport(identifier);
    input.standards[0] = { id: 'happy-typical', status: 'covered', existingTests: [ref('cart accepts')] };
    const result = view(await submitCoverageReport(root, input));
    assert.equal(result.accepted, true);
    assert.match(result.nextStep, /suggest_additional_tests/);
    assert.equal(result.report.standards[0].resolution, 'covered');
    assert.deepEqual((await loadSession(root, identifier)).state.coverageReport, result.report);
  });
});

test('accepts partial gap with enough proposals and missing with one, but rejects missing details', async () => {
  await withSession(async (root: string, identifier: string) => {
    const session = await loadSession(root, identifier);
    session.state.tags = ['number'];
    await saveSession(root, identifier, session);
    const input = validReport(identifier);
    input.standards = decisions(['number']);
    const index = input.standards.findIndex((entry) => entry.id === 'boundary-numeric-limits');
    input.standards[index] = { id: 'boundary-numeric-limits', status: 'covered', existingTests: [ref('cart accepts')], proposedTests: [proposal('lower edge'), proposal('upper edge')] };
    const missing = input.standards.findIndex((entry) => entry.id === 'boundary-numeric-sign');
    input.standards[missing] = { id: 'boundary-numeric-sign', status: 'missing', proposedTests: [proposal('negative input')] };
    const accepted = view(await submitCoverageReport(root, input));
    assert.equal(accepted.accepted, true);
    assert.equal(accepted.report.standards[index].resolution, 'partial');
    input.standards[index]!.proposedTests!.pop();
    input.standards[missing]!.proposedTests![0]!.input = ' ';
    const rejected = view(await submitCoverageReport(root, input));
    assert.equal(rejected.accepted, false);
    assert.match(rejected.corrections.join(' '), /Propose 2 concrete test/);
    assert.match(rejected.corrections.join(' '), /nonblank input/);
    assert.equal((await loadSession(root, identifier)).state.coverageReport?.standards[index]?.resolution, 'partial');
  });
});

test('collects corrections for incomplete, duplicate, unknown, dishonest, and incomplete impact entries', async () => {
  await withSession(async (root: string, identifier: string) => {
    const input = validReport(identifier);
    input.standards = [
      { id: 'happy-typical', status: 'covered', existingTests: [ref('absent'), ref('absent')] },
      { id: 'happy-typical', status: 'covered', existingTests: [ref('cart accepts')] },
      { id: 'not-in-catalog', status: 'missing', proposedTests: [proposal('same')] },
    ];
    input.requirementTests = [proposal('cart accepts'), proposal('cart accepts')];
    input.impact = [{ test: ref('cart accepts'), status: 'unaffected', reason: '' }];
    const result = view(await submitCoverageReport(root, input));
    assert.equal(result.accepted, false);
    const message = result.corrections.join('\n');
    for (const expected of ['has 2 entries', 'has no entry', 'not-in-catalog', 'not found', 'more than once', 'collides with existing', 'repeats proposed', 'cart rejects', 'needs a reason']) {
      assert.match(message, new RegExp(expected));
    }
    assert.equal((await loadSession(root, identifier)).state.coverageReport, null);
  });
});

test('Generic references are checked in snapshots with a reduced-guarantee note', async () => {
  await withSession(async (root: string, identifier: string) => {
    const input = validReport(identifier);
    input.requirementTests[0]!.filePath = 'test/cart_test.dart';
    input.standards[0] = { id: 'happy-typical', status: 'covered', existingTests: [ref('cart accepts')] };
    const result = view(await submitCoverageReport(root, input));
    assert.equal(result.accepted, true);
    assert.match(result.note, /completeness cannot be proven/);
    input.standards[0]!.existingTests = [ref('made up')];
    const rejected = view(await submitCoverageReport(root, input));
    assert.match(rejected.corrections.join(' '), /saved snapshot/);
  }, { generic: true });
});

test('rejects missing proposals, unjustified waivers, and duplicate or unreferenced impact entries', async () => {
  await withSession(async (root: string, identifier: string) => {
    const input = validReport(identifier);
    input.standards[0] = { id: 'happy-typical', status: 'missing', proposedTests: [] };
    input.standards[1] = { id: 'happy-requirement-traceability', status: 'not-applicable', reason: ' ' };
    input.impact.push({ test: ref('cart accepts'), status: 'needs-modification', reason: 'changed' });
    const rejected = view(await submitCoverageReport(root, input));
    const message = rejected.corrections.join('\n');
    assert.match(message, /Propose at least one test/);
    assert.match(message, /human-readable reason/);
    assert.match(message, /repeats test "cart accepts"/);
    assert.match(message, /named requirement reference/);
  });
});

test('new mode accepts no impact inventory and rejects impact entries', async () => {
  await withSession(async (root: string, identifier: string) => {
    const input: ReportInput = { identifier, standards: decisions(), requirementTests: [proposal('new test')], impact: [] };
    assert.equal((await submitCoverageReport(root, input)).accepted, true);
    input.impact.push({ test: ref('cart accepts'), status: 'unaffected', reason: 'no change' });
    const rejected = view(await submitCoverageReport(root, input));
    assert.match(rejected.corrections.join(' '), /new-mode session/);
  }, { mode: 'new' });
});

test('tag changes invalidate an accepted report; registered tool enforces the phase', async () => {
  await withSession(async (root: string, identifier: string) => {
    const server = new McpServer({ name: 'coverage-test', version: '1.0.0' });
    registerSubmitCoverageReportTool(server, root);
    registerGetApplicableStandardsTool(server, root);
    const submit = registeredTool(server, 'submit_coverage_report').handler;
    const standards = registeredTool(server, 'get_applicable_standards').handler;
    const accepted = await submit(validReport(identifier));
    assert.equal(accepted.isError, undefined);
    await standards({ identifier, tags: ['number'] });
    assert.equal((await loadSession(root, identifier)).state.coverageReport, null);
    const incomplete = await submit(validReport(identifier));
    assert.equal(incomplete.isError, true);
    assert.match(incomplete.content[0]!.text, /boundary-numeric-limits.*has no entry/);
    const session = await loadSession(root, identifier);
    session.state.phase = 'approval';
    await saveSession(root, identifier, session);
    const outOfPhase = await submit(validReport(identifier));
    assert.equal(outOfPhase.isError, true);
    assert.match(outOfPhase.content[0]!.text, /only allowed in propose/);
  });
});

test('schema errors retain the session phase and leave the report unchanged', async () => {
  await withSession(async (root: string, identifier: string) => {
    const result = view(await submitCoverageReport(root, { identifier, standards: 'invalid' }));
    assert.equal(result.accepted, false);
    assert.equal(result.currentPhase, 'propose');
    assert.ok(result.corrections.length >= 1);
    assert.equal((await loadSession(root, identifier)).state.coverageReport, null);
  });
});

test('a guard test needs a reason, is kept in the accepted report, and is refused in Generic mode', async () => {
  await withSession(async (root: string, identifier: string) => {
    const blank = validReport(identifier);
    blank.requirementTests = [{ ...proposal('threshold uses subtotal'), guard: { reason: ' ' } }];
    assert.match(view(await submitCoverageReport(root, blank)).corrections.join(' '), /is a guard test and needs a reason/);
    const input = validReport(identifier);
    input.requirementTests = [{ ...proposal('threshold uses subtotal'), guard: { reason: 'Protects R6.' } }];
    assert.equal(view(await submitCoverageReport(root, input)).accepted, true);
    assert.deepEqual((await loadSession(root, identifier)).state.coverageReport?.requirementTests[0]?.guard, { reason: 'Protects R6.' });
  });
  await withSession(async (root: string, identifier: string) => {
    const input: ReportInput = { identifier, standards: decisions(), impact: [], requirementTests: [{ ...proposal('guarded'), filePath: 'test/cart_test.dart', guard: { reason: 'Protects R6.' } }] };
    assert.match(view(await submitCoverageReport(root, input)).corrections.join(' '), /Guard tests need Full adapter per-test results/);
  }, { generic: true, mode: 'new' });
});
