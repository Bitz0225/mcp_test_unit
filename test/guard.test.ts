import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { createSession, loadSession, saveSession } from '../src/sessionStore.ts';
import { startCycle } from '../src/cycle/start.ts';
import { writeTestFile } from '../src/cycle/write.ts';
import { verifyRed } from '../src/cycle/red.ts';
import { verifyGreen } from '../src/cycle/green.ts';
import { verifyRefactor } from '../src/cycle/refactor.ts';
import { view } from './helpers.ts';

const guardTest = "import 'package:test/test.dart';\nvoid main() { test('threshold uses subtotal', () {}); }\n";

/**
 * Full-adapter guard cycle against a fake `dart` on PATH. The fake reports the one test as passed or failed
 * according to GUARD_RESULT, so the test controls what the runner sees.
 */
test('a guard test must pass in Red, finishes the cycle, and is listed in the final summary', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'mcp-guard-')));
  const originalPath = process.env.PATH;
  try {
    await mkdir(join(root, 'lib'));
    await mkdir(join(root, 'test'));
    await writeFile(join(root, 'lib', 'cart.dart'), 'int total(int subtotal) => subtotal;\n');
    await writeFile(join(root, 'pubspec.yaml'), 'name: cart\n');
    const url = pathToFileURL(join(root, 'test', 'cart_test.dart')).href;
    const bin = join(root, 'bin');
    await mkdir(bin);
    await writeFile(join(bin, 'dart.cjs'), `
const passed = process.env.GUARD_RESULT !== 'failure';
const events = [
  { type: 'testStart', test: { id: 1, name: 'threshold uses subtotal', line: 2, url: ${JSON.stringify(url)} } },
  ...(passed ? [] : [{ type: 'error', testID: 1, error: 'Expected: 38500 Actual: 42500', stackTrace: '', isFailure: true }]),
  { type: 'testDone', testID: 1, result: passed ? 'success' : 'failure', skipped: false },
  { type: 'done', success: passed },
];
process.stdout.write(events.map((event) => JSON.stringify(event)).join('\\n') + '\\n');
process.exitCode = passed ? 0 : 1;
`);
    await writeFile(join(bin, 'dart'), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/dart.cjs" "$@"\n`);
    await chmod(join(bin, 'dart'), 0o755);
    await writeFile(join(bin, 'dart.cmd'), `@"${process.execPath}" "%~dp0dart.cjs" %*\r\n`);
    process.env.PATH = `${bin}${delimiter}${originalPath ?? ''}`;

    const { identifier } = await createSession(root, { title: 'Cart', requirements: 'Fever threshold uses the subtotal.', targetPath: 'lib/cart.dart' });
    const session = await loadSession(root, identifier);
    session.state.phase = 'ready';
    session.state.configuration = { status: 'resolved', language: 'dart', framework: 'dart', testDirectory: 'test', baseCommand: { executable: 'dart', args: ['test'] }, guarantees: 'full' };
    session.state.planLocked = true;
    const reference = { framework: 'dart' as const, guarantees: 'full' as const, exitCode: 0, timedOut: false, durationMs: 0, tests: [], errors: [], warnings: [] };
    session.state.baseline = reference;
    session.state.reference = reference;
    session.state.behaviors = [{
      id: 'b1', kind: 'add', source: { type: 'requirement' }, filePath: 'test/cart_test.dart', status: 'pending',
      test: { name: 'threshold uses subtotal', input: '50000, gold, fever', expectedOutcome: '38500' },
      guard: { reason: 'Protects R6: the fever threshold uses the subtotal before membership.' },
    }];
    session.snapshots['test/cart_test.dart'] = null;
    await saveSession(root, identifier, session);

    assert.equal((await startCycle(root, { identifier })).currentPhase, 'red');
    await writeTestFile(root, { identifier, content: guardTest });
    process.env.GUARD_RESULT = 'failure';
    const failed = view(await verifyRed(root, { identifier }));
    assert.equal(failed.currentPhase, 'red');
    assert.match(failed.findings.join(' '), /Guard test must pass on the current code; it was failed \(assertion\)/);
    process.env.GUARD_RESULT = 'success';
    const red = view(await verifyRed(root, { identifier }));
    assert.equal(red.currentPhase, 'green', JSON.stringify(red));
    assert.equal(view(await verifyGreen(root, { identifier })).currentPhase, 'refactor');
    const done = view(await verifyRefactor(root, { identifier }));
    assert.equal(done.currentPhase, 'done', JSON.stringify(done));
    assert.deepEqual(done.finalSummary.guardTests, [{ id: 'b1', name: 'threshold uses subtotal', reason: 'Protects R6: the fever threshold uses the subtotal before membership.' }]);
  } finally {
    process.env.PATH = originalPath;
    delete process.env.GUARD_RESULT;
    await rm(root, { recursive: true, force: true });
  }
});
