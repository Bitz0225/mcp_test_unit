import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { createSession, loadSession, saveSession } from '../src/sessionStore.ts';
import { runDartTests } from '../src/testRunner/run.ts';
import { startCycle } from '../src/cycle/start.ts';
import { writeTestFile } from '../src/cycle/write.ts';
import { verifyRed } from '../src/cycle/red.ts';
import { verifyGreen } from '../src/cycle/green.ts';
import { verifyRefactor } from '../src/cycle/refactor.ts';
import { amendPlan } from '../src/amendPlan.ts';
import { registerApprovePlanTool } from '../src/tools/approvePlan.ts';
import { approves, confirms, registeredTool } from '../test/helpers.ts';

const fixture = new URL('../fixtures/flutter-adapter/', import.meta.url);
const root = await mkdtemp(join(tmpdir(), 'mcp-flutter-amendment-'));
try {
  await mkdir(join(root, 'lib'));
  await mkdir(join(root, 'test'));
  // Copy the already-resolved fixture state exactly (including .dart_tool and file timestamps) so that
  // `flutter test` does not run an implicit pub get, whose non-JSON output the adapter treats as inconclusive.
  for (const path of ['pubspec.yaml', 'pubspec.lock', '.dart_tool']) await cp(new URL(path, fixture), join(root, path), { recursive: true, preserveTimestamps: true });
  await writeFile(join(root, 'lib', 'value.dart'), 'int value() => 1;\n');
  const oldTest = "import 'package:flutter_test/flutter_test.dart';\nimport '../lib/value.dart';\nvoid main() { test('old value', () { expect(value(), 1); }); }\n";
  await writeFile(join(root, 'test', 'old_test.dart'), oldTest);
  const baseline = await runDartTests({ framework: 'flutter', projectRoot: root, testDirectory: join(root, 'test') });
  assert.equal(baseline.exitCode, 0, JSON.stringify(baseline));
  const { identifier } = await createSession(root, { title: 'Value', requirements: 'Value changes from one to two.', targetPath: 'lib/value.dart' });
  const session = await loadSession(root, identifier);
  session.state.phase = 'ready';
  session.state.configuration = { status: 'resolved', guarantees: 'full', language: 'dart', framework: 'flutter', testDirectory: 'test', baseCommand: { executable: 'flutter', args: ['test'] } };
  session.state.baseline = baseline;
  session.state.reference = baseline;
  session.state.planLocked = true;
  session.state.relatedTestFiles = ['test/old_test.dart'];
  session.state.relatedTests = [{ filePath: 'test/old_test.dart', testNames: ['old value'] }];
  session.state.behaviors = [{ ...{ id: 'b1', kind: 'add', source: { type: 'requirement' }, filePath: 'test/value_test.dart', test: { name: 'new value', input: 'value()', expectedOutcome: '2' } }, status: 'pending' }];
  session.snapshots['test/old_test.dart'] = oldTest;
  session.snapshots['test/value_test.dart'] = null;
  await saveSession(root, identifier, session);
  await startCycle(root, { identifier });
  await writeTestFile(root, { identifier, content: "import 'package:flutter_test/flutter_test.dart';\nimport '../lib/value.dart';\nvoid main() { test('new value', () { expect(value(), 2); }); }\n" });
  const red = await verifyRed(root, { identifier });
  assert.equal(red.currentPhase, 'green', JSON.stringify(red));
  await writeFile(join(root, 'lib', 'value.dart'), 'int value() => 2;\n');
  const blocked = await verifyGreen(root, { identifier });
  assert.equal(blocked.advanced, false);
  assert.match(blocked.impacted.join(' '), /old value/);
  const submission = await amendPlan(root, { identifier, behaviors: [{ kind: 'repair', filePath: 'test/old_test.dart', test: { name: 'old value' }, reason: 'The old expectation is obsolete.', requirementReference: 'Value changes from one to two.' }] }, confirms());
  assert.equal(submission.currentPhase, 'approval');
  const server = new McpServer({ name: 'amendment-demo', version: '1.0.0' });
  registerApprovePlanTool(server, root);
  const approval = JSON.parse((await registeredTool(server, 'approve_plan').handler({ identifier }, approves())).content[0].text);
  assert.equal(approval.currentPhase, 'ready');
  assert.equal(approval.behaviors[0].status, 'suspended');
  assert.equal((await startCycle(root, { identifier })).currentPhase, 'green');
  await writeTestFile(root, { identifier, content: oldTest.replace('expect(value(), 1)', 'expect(value(), 2)') });
  assert.equal((await verifyGreen(root, { identifier })).currentPhase, 'refactor');
  assert.equal((await verifyRefactor(root, { identifier })).currentPhase, 'green');
  assert.equal((await verifyGreen(root, { identifier })).currentPhase, 'refactor');
  assert.equal((await verifyRefactor(root, { identifier })).currentPhase, 'done');
  process.stderr.write('PASS Milestone 8 Flutter amendment and repair\n');
} finally {
  await rm(root, { recursive: true, force: true });
}
