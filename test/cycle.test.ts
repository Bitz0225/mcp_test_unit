import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSession, loadSession, saveSession } from '../src/sessionStore.ts';
import { runGenericTests } from '../src/testRunner/run.ts';
import { startCycle } from '../src/cycle/start.ts';
import { writeTestFile } from '../src/cycle/write.ts';
import { verifyRed } from '../src/cycle/red.ts';
import { verifyGreen } from '../src/cycle/green.ts';
import { verifyRefactor } from '../src/cycle/refactor.ts';
import { runSessionTests } from '../src/cycle/run.ts';
import { view, type SessionAction } from './helpers.ts';

const redTest = `const { test } = require('node:test');\nconst assert = require('node:assert/strict');\ntest('new value', () => assert.equal(require('../lib/value.cjs').value, 1));\n`;

async function withCycle(action: SessionAction) {
  const root = await mkdtemp(join(tmpdir(), 'mcp-cycle-'));
  try {
    await mkdir(join(root, 'lib'));
    await mkdir(join(root, 'test'));
    await writeFile(join(root, 'lib', 'value.cjs'), 'module.exports = { value: 0 };\n');
    await writeFile(join(root, 'test', 'pass.test.cjs'), "const { test } = require('node:test'); test('passes', () => {});\n");
    await writeFile(join(root, 'test', 'runner.cjs'), "for (const name of require('node:fs').readdirSync(__dirname).filter((file) => file.endsWith('.test.cjs'))) require('./' + name);\n");
    const command = { executable: process.execPath, args: ['test/runner.cjs'], source: 'human-confirmed' as const };
    const baseline = await runGenericTests(root, command);
    assert.equal(baseline.exitCode, 0);
    const { identifier } = await createSession(root, { title: 'Value', requirements: 'Return one.', targetPath: 'lib/value.cjs' });
    const session = await loadSession(root, identifier);
    session.state.phase = 'ready';
    session.state.configuration = { status: 'resolved', guarantees: 'reduced', framework: 'node:test', testDirectory: 'test', testFileSuffix: '.test.cjs', baseCommand: command };
    session.state.planLocked = true;
    session.state.baseline = baseline;
    session.state.reference = baseline;
    session.state.behaviors = [{ ...{ id: 'b1', kind: 'add', source: { type: 'requirement' }, filePath: 'test/value.test.cjs', test: { name: 'new value', input: 'value', expectedOutcome: 'one' } }, status: 'pending' }];
    session.snapshots['test/value.test.cjs'] = null;
    await saveSession(root, identifier, session);
    await action(root, identifier);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('Generic cycle verifies Red, Green, Refactor, returns the final summary once, and deletes only its session file', async () => {
  await withCycle(async (root: string, identifier: string) => {
    assert.equal((await startCycle(root, { identifier })).currentPhase, 'red');
    assert.match(view(await runSessionTests(root, { identifier, scope: 'target' }).catch((error: Error) => error)).message, /unavailable in Generic/);
    assert.deepEqual(view(await verifyRed(root, { identifier })).findings, ['Write the bound test file before verifying Red.']);
    await writeTestFile(root, { identifier, content: redTest });
    assert.equal((await loadSession(root, identifier)).snapshots['test/value.test.cjs'], null);
    await writeTestFile(root, { identifier, content: redTest });
    assert.equal((await loadSession(root, identifier)).snapshots['test/value.test.cjs'], null);
    const red = view(await verifyRed(root, { identifier }));
    assert.equal(red.currentPhase, 'green', JSON.stringify(red));
    const blockedGreen = view(await verifyGreen(root, { identifier }));
    assert.equal(blockedGreen.advanced, false);
    assert.deepEqual(blockedGreen.findings, ['Generic Green requires the whole suite to exit 0.']);
    assert.equal((await loadSession(root, identifier)).state.phase, 'green');
    await writeFile(join(root, 'lib', 'value.cjs'), 'module.exports = { value: 1 };\n');
    assert.equal((await verifyGreen(root, { identifier })).currentPhase, 'refactor');
    await writeFile(join(root, 'lib', 'value.cjs'), 'module.exports = { value: 0 };\n');
    const blockedRefactor = view(await verifyRefactor(root, { identifier }));
    assert.equal(blockedRefactor.advanced, false);
    assert.deepEqual(blockedRefactor.findings, ['Generic Refactor requires the whole suite to exit 0.']);
    assert.equal((await loadSession(root, identifier)).state.phase, 'refactor');
    await writeFile(join(root, 'lib', 'value.cjs'), 'module.exports = { value: 1 };\n');
    const finished = view(await verifyRefactor(root, { identifier }));
    assert.equal(finished.currentPhase, 'done');
    assert.equal(finished.behavior.status, 'done');
    assert.equal(finished.finalSummary.phase, 'done');
    assert.equal(finished.sessionFileDeleted, true);
    await assert.rejects(loadSession(root, identifier), { code: 'ENOENT' });
    assert.deepEqual(await readdir(join(root, 'test_sessions')), []);
    assert.equal((await readFile(join(root, 'test', 'value.test.cjs'), 'utf8')), redTest);
    assert.equal((await readFile(join(root, 'lib', 'value.cjs'), 'utf8')), 'module.exports = { value: 1 };\n');
    assert.equal((await readFile(join(root, 'test', 'pass.test.cjs'), 'utf8')).includes('passes'), true);
  });
});

test('older approved sessions without bound snapshots cannot start a cycle', async () => {
  await withCycle(async (root: string, identifier: string) => {
    const session = await loadSession(root, identifier);
    delete session.snapshots['test/value.test.cjs'];
    await saveSession(root, identifier, session);
    await assert.rejects(startCycle(root, { identifier }), /Create a fresh session/);
    assert.equal((await loadSession(root, identifier)).state.phase, 'ready');
  });
});

test('Red source guard blocks advancement after implementation edits', async () => {
  await withCycle(async (root: string, identifier: string) => {
    await startCycle(root, { identifier });
    await writeTestFile(root, { identifier, content: redTest });
    await writeFile(join(root, 'lib', 'value.cjs'), 'module.exports = { value: 1 };\n');
    const sourceChanged = view(await verifyRed(root, { identifier }));
    assert.equal(sourceChanged.advanced, false);
    assert.match(sourceChanged.findings.join(' '), /Implementation belongs in Green/);
    await writeFile(join(root, 'lib', 'value.cjs'), 'module.exports = { value: 0 };\n');
    const red = view(await verifyRed(root, { identifier }));
    assert.equal(red.advanced, true, JSON.stringify(red));
    await writeTestFile(root, { identifier, content: redTest }).then(() => assert.fail('write_test_file must be phase gated'), () => {});
  });
});

test('addition-only and locked-file checks protect the bound file', async () => {
  await withCycle(async (root: string, identifier: string) => {
    const oldContent = "const { test } = require('node:test'); test('existing', () => {});\n";
    await writeFile(join(root, 'test', 'value.test.cjs'), oldContent);
    const approved = await loadSession(root, identifier);
    approved.snapshots['test/value.test.cjs'] = oldContent;
    await saveSession(root, identifier, approved);
    await startCycle(root, { identifier });
    await writeTestFile(root, { identifier, content: redTest });
    const invalidRed = view(await verifyRed(root, { identifier }));
    assert.match(invalidRed.findings.join(' '), /Addition-only violation/);
    const addedTest = "test('new value', () => require('node:assert/strict').equal(require('../lib/value.cjs').value, 1));\n";
    await writeTestFile(root, { identifier, content: `${oldContent}${addedTest}` });
    const red = view(await verifyRed(root, { identifier }));
    assert.equal(red.advanced, true, JSON.stringify(red));
    await writeFile(join(root, 'test', 'value.test.cjs'), `${oldContent}${addedTest}// tampered\n`);
    const invalidGreen = view(await verifyGreen(root, { identifier }));
    assert.match(invalidGreen.findings.join(' '), /locked test file changed/);
    assert.equal((await loadSession(root, identifier)).state.phase, 'green');
  });
});

test('finished-cycle files stay protected during a later behavior', async () => {
  await withCycle(async (root: string, identifier: string) => {
    const session = await loadSession(root, identifier);
    const second = { id: 'b2', kind: 'add', source: { type: 'requirement' }, filePath: 'test/second.test.cjs', test: { name: 'second value', input: 'value', expectedOutcome: 'two' } } as const;
    session.state.behaviors.push({ ...second, status: 'pending' });
    session.snapshots['test/second.test.cjs'] = null;
    await saveSession(root, identifier, session);
    await startCycle(root, { identifier });
    await writeTestFile(root, { identifier, content: redTest });
    const red = view(await verifyRed(root, { identifier }));
    assert.equal(red.advanced, true, JSON.stringify(red));
    await writeFile(join(root, 'lib', 'value.cjs'), 'module.exports = { value: 1 };\n');
    await verifyGreen(root, { identifier });
    assert.equal((await verifyRefactor(root, { identifier })).currentPhase, 'ready');
    await startCycle(root, { identifier, behaviorId: 'b2' });
    await writeTestFile(root, { identifier, content: `const { test } = require('node:test'); const assert = require('node:assert/strict'); test('second value', () => assert.equal(require('../lib/value.cjs').value, 2));\n` });
    await writeFile(join(root, 'test', 'value.test.cjs'), `${redTest}// later edit\n`);
    const blocked = view(await verifyRed(root, { identifier }));
    assert.equal(blocked.advanced, false);
    assert.match(blocked.findings.join(' '), /Protected or locked test file changed/);
  });
});

test('write_test_file refuses to overwrite a file that appeared after an absent approval snapshot', async () => {
  await withCycle(async (root: string, identifier: string) => {
    await startCycle(root, { identifier });
    await writeFile(join(root, 'test', 'value.test.cjs'), '// created by someone else\n');
    await assert.rejects(writeTestFile(root, { identifier, content: redTest }), /was absent at approval but exists now/);
    assert.equal(await readFile(join(root, 'test', 'value.test.cjs'), 'utf8'), '// created by someone else\n');
  });
});

test('a modify behavior returns its diff from verify_green and repeats it in the final summary', async () => {
  await withCycle(async (root: string, identifier: string) => {
    const before = "const { test } = require('node:test');\nconst assert = require('node:assert/strict');\ntest('new value', () => assert.equal(require('../lib/value.cjs').value, 0));\n";
    await writeFile(join(root, 'test', 'value.test.cjs'), before);
    const session = await loadSession(root, identifier);
    session.snapshots['test/value.test.cjs'] = before;
    session.state.relatedTestFiles = ['test/value.test.cjs'];
    session.state.relatedTests = [{ filePath: 'test/value.test.cjs', testNames: ['new value'] }];
    session.state.behaviors = [{ ...{ id: 'b1', kind: 'modify', source: { type: 'impact', requirementReference: 'R1' }, reason: 'Requirement changed.', filePath: 'test/value.test.cjs', test: { name: 'new value' } }, status: 'pending' }];
    await saveSession(root, identifier, session);
    await startCycle(root, { identifier });
    await writeTestFile(root, { identifier, content: redTest });
    const red = view(await verifyRed(root, { identifier }));
    assert.equal(red.currentPhase, 'green', JSON.stringify(red));
    await writeFile(join(root, 'lib', 'value.cjs'), 'module.exports = { value: 1 };\n');
    const green = view(await verifyGreen(root, { identifier }));
    assert.equal(green.currentPhase, 'refactor', JSON.stringify(green));
    assert.equal(green.diff.before, before);
    assert.equal(green.diff.after, redTest);
    const finished = view(await verifyRefactor(root, { identifier }));
    assert.equal(finished.finalSummary.changedTestDiffs.length, 1);
    assert.deepEqual(finished.finalSummary.changedTestDiffs[0], { behaviorId: 'b1', kind: 'modify', filePath: 'test/value.test.cjs', before, after: redTest });
  });
});
