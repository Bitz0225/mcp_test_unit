import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { McpServer } from '@modelcontextprotocol/server';
import { createSession, loadSession, saveSession } from '../src/sessionStore.ts';
import { registerApprovePlanTool } from '../src/tools/approvePlan.ts';
import { registerConfigureSessionTool } from '../src/tools/configureSession.ts';
import { registerFindRelatedTestsTool } from '../src/tools/findRelatedTests.ts';
import { registerRunTestsTool } from '../src/tools/runTests.ts';
import { registerSuggestAdditionalTestsTool } from '../src/tools/suggestAdditionalTests.ts';
import { approves, registeredTool } from './helpers.ts';

test('error responses in a Generic session carry the reduced-guarantees note (AGENTS.md §5.3)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mcp-generic-notes-'));
  try {
    const { identifier } = await createSession(root, { title: 'Value', requirements: 'Return one.', targetPath: 'lib/value.cjs' });
    const session = await loadSession(root, identifier);
    session.state.phase = 'ready';
    session.state.configuration = { status: 'resolved', guarantees: 'reduced', testDirectory: 'test' };
    await saveSession(root, identifier, session);
    const server = new McpServer({ name: 'notes-test', version: '1.0.0' });
    for (const register of [registerFindRelatedTestsTool, registerConfigureSessionTool, registerRunTestsTool, registerSuggestAdditionalTestsTool, registerApprovePlanTool]) {
      register(server, root);
    }
    const calls: [string, object][] = [
      ['find_related_tests', { identifier }],
      ['configure_session', { identifier, language: 'js', framework: 'node', testDirectory: 'test', baseCommand: { executable: 'node', args: ['--test'] } }],
      ['run_tests', { identifier }],
      ['suggest_additional_tests', { identifier }],
      ['approve_plan', { identifier }],
    ];
    for (const [name, args] of calls) {
      const result = await registeredTool(server, name).handler(args, approves());
      assert.equal(result.isError, true, name);
      const body = JSON.parse(result.content[0]!.text);
      assert.match(body.error, /only allowed in/, name);
      assert.match(body.note, /^Reduced guarantees:/, name);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('approve_plan correction bodies carry the note in a Generic session', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mcp-generic-corrections-'));
  try {
    await mkdir(join(root, 'test'));
    const { identifier } = await createSession(root, { title: 'Value', requirements: 'Return one.', targetPath: 'lib/value.cjs' });
    const server = new McpServer({ name: 'corrections-test', version: '1.0.0' });
    registerApprovePlanTool(server, root);
    const approve = async () => JSON.parse((await registeredTool(server, 'approve_plan').handler({ identifier }, approves())).content[0]!.text);

    // Initial plan: an amendment-sourced behavior is not allowed before approval.
    const session = await loadSession(root, identifier);
    session.state.phase = 'approval';
    session.state.configuration = { status: 'resolved', guarantees: 'reduced', testDirectory: 'test', testFileSuffix: '.test.cjs' };
    session.state.coverageReport = { standards: [], requirementTests: [], impact: [] };
    session.state.draftPlan = [{ kind: 'add', filePath: 'test/a.test.cjs', source: { type: 'amendment', requirementReference: 'R1' }, test: { name: 'a', input: 'i', expectedOutcome: 'o' } }];
    await saveSession(root, identifier, session);
    const initial = await approve();
    assert.match(initial.error, /does not satisfy the accepted coverage report/);
    assert.match(initial.note, /^Reduced guarantees:/);

    // Amendment: Generic mode cannot approve a Path B repair.
    const amending = await loadSession(root, identifier);
    amending.state.draftPlan = [];
    amending.state.planLocked = true;
    amending.state.amendment = { returnPhase: 'ready', proposed: [{ kind: 'repair', filePath: 'test/a.test.cjs', source: { type: 'amendment', requirementReference: 'R1' }, test: { name: 'a' }, reason: 'Obsolete.' }], impactEvidence: [] };
    await saveSession(root, identifier, amending);
    const amendment = await approve();
    assert.match(amendment.error, /amendment needs corrections/);
    assert.match(amendment.note, /^Reduced guarantees:/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
