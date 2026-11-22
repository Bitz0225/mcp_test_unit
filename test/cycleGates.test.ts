import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSession, loadSession, saveSession } from '../src/sessionStore.ts';
import { startCycle } from '../src/cycle/start.ts';
import { writeTestFile } from '../src/cycle/write.ts';
import { verifyRed } from '../src/cycle/red.ts';
import { view } from './helpers.ts';

test('cycle gate requires approval, snapshots before writing, and rejects source edits in Red', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mcp-cycle-gate-'));
  try {
    await mkdir(join(root, 'lib'));
    await mkdir(join(root, 'test'));
    await writeFile(join(root, 'lib', 'value.cjs'), 'module.exports = 0;\n');
    const { identifier } = await createSession(root, { title: 'Value', requirements: 'Return one.', targetPath: 'lib/value.cjs' });
    await assert.rejects(startCycle(root, { identifier }), /only allowed in ready/);
    const session = await loadSession(root, identifier);
    session.state.phase = 'ready';
    session.state.configuration = { status: 'resolved', guarantees: 'reduced', testDirectory: 'test', testFileSuffix: '.test.cjs', baseCommand: { executable: process.execPath, args: ['--test'] } };
    session.state.baseline = { framework: 'generic', guarantees: 'reduced', exitCode: 0, timedOut: false, durationMs: 0, tests: [], errors: [], warnings: [] };
    session.state.reference = session.state.baseline;
    session.state.behaviors = [{ ...{ id: 'b1', kind: 'add', source: { type: 'requirement' }, filePath: 'test/value.test.cjs', test: { name: 'new value', input: '0', expectedOutcome: '1' } }, status: 'pending' }];
    session.snapshots['test/value.test.cjs'] = null;
    await saveSession(root, identifier, session);
    await assert.rejects(startCycle(root, { identifier }), /not human-approved/);
    session.state.planLocked = true;
    delete session.snapshots['test/value.test.cjs'];
    await saveSession(root, identifier, session);
    await assert.rejects(startCycle(root, { identifier }), /Create a fresh session/);
    session.snapshots['test/value.test.cjs'] = null;
    await saveSession(root, identifier, session);
    assert.equal((await startCycle(root, { identifier })).behavior.status, 'active');
    await assert.rejects(startCycle(root, { identifier }), /only allowed in ready/);
    await writeTestFile(root, { identifier, content: 'new test content\n' });
    assert.equal((await loadSession(root, identifier)).snapshots['test/value.test.cjs'], null);
    await writeFile(join(root, 'lib', 'value.cjs'), 'module.exports = 1;\n');
    const blocked = view(await verifyRed(root, { identifier }));
    assert.equal(blocked.advanced, false);
    assert.match(blocked.findings.join(' '), /Implementation belongs in Green/);
    assert.equal((await loadSession(root, identifier)).state.phase, 'red');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
