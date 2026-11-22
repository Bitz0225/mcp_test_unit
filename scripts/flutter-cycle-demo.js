import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSession, loadSession, saveSession } from '../src/sessionStore.ts';
import { runDartTests } from '../src/testRunner/run.ts';
import { startCycle } from '../src/cycle/start.ts';
import { writeTestFile } from '../src/cycle/write.ts';
import { verifyRed } from '../src/cycle/red.ts';
import { verifyGreen } from '../src/cycle/green.ts';
import { verifyRefactor } from '../src/cycle/refactor.ts';

const fixture = new URL('../fixtures/flutter-adapter/', import.meta.url);
const root = await mkdtemp(join(tmpdir(), 'mcp-flutter-cycle-'));
try {
  await mkdir(join(root, '.dart_tool'));
  await mkdir(join(root, 'lib'));
  await mkdir(join(root, 'test'));
  for (const path of ['pubspec.yaml', 'pubspec.lock', '.dart_tool/package_config.json', 'test/pass_test.dart']) {
    await writeFile(join(root, path), await readFile(new URL(path, fixture)));
  }
  await writeFile(join(root, 'lib', 'value.dart'), 'int value() => 1;\n');
  const baseline = await runDartTests({ framework: 'flutter', projectRoot: root, testDirectory: join(root, 'test') });
  assert.equal(baseline.exitCode, 0, JSON.stringify(baseline));
  const { identifier } = await createSession(root, { title: 'Value', requirements: 'Return two.', targetPath: 'lib/value.dart' });
  const session = await loadSession(root, identifier);
  session.state.phase = 'ready';
  session.state.configuration = { status: 'resolved', guarantees: 'full', language: 'dart', framework: 'flutter', testDirectory: 'test', baseCommand: { executable: 'flutter', args: ['test'] } };
  session.state.baseline = baseline;
  session.state.reference = baseline;
  session.state.planLocked = true;
  session.state.behaviors = [{ ...{ id: 'b1', kind: 'add', source: { type: 'requirement' }, filePath: 'test/value_test.dart', test: { name: 'new value', input: 'value()', expectedOutcome: '2' } }, status: 'pending' }];
  session.snapshots['test/value_test.dart'] = null;
  await saveSession(root, identifier, session);
  assert.equal((await startCycle(root, { identifier })).currentPhase, 'red');
  await writeTestFile(root, { identifier, content: "import 'package:flutter_test/flutter_test.dart';\nimport '../lib/value.dart';\nvoid main() { test('new value', () { expect(value(), 2); }); }\n" });
  const red = await verifyRed(root, { identifier });
  assert.equal(red.currentPhase, 'green', JSON.stringify(red));
  assert.equal(red.run.tests.find((item) => item.name === 'new value')?.failureKind, 'assertion');
  await writeFile(join(root, 'lib', 'value.dart'), 'int value() => 2;\n');
  const green = await verifyGreen(root, { identifier });
  assert.equal(green.currentPhase, 'refactor', JSON.stringify(green));
  const refactor = await verifyRefactor(root, { identifier });
  assert.equal(refactor.currentPhase, 'done', JSON.stringify(refactor));
  process.stderr.write('PASS Milestone 7 Flutter Red Green Refactor\n');
} finally {
  await rm(root, { recursive: true, force: true });
}
