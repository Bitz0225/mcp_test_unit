import assert from 'node:assert/strict';
import { chmod, mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { runProcess } from '../src/testRunner/process.ts';
import { buildDartCommand, detectDartProject, listDartTestFiles } from '../src/testRunner/adapter.ts';
import { parseDartJson } from '../src/testRunner/dartJson.ts';
import { exceptionOriginatesIn } from '../src/testRunner/origin.ts';
import { normalizeRunnerLocation, runDartTests, runGenericTests } from '../src/testRunner/run.ts';
import { DEFAULT_TEST_TIMEOUT_MS } from '../src/testRunner/types.ts';
import { markWidgetTests } from '../src/testRunner/widgets.ts';
import type { TestCaseResult } from '../src/testRunner/types.ts';

async function withProject(files: Record<string, string>, action: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'mcp-unit-test-'));
  try {
    for (const [path, content] of Object.entries(files)) {
      const fullPath = join(root, path);
      await mkdir(join(fullPath, '..'), { recursive: true });
      await writeFile(fullPath, content);
    }
    await action(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('detects Flutter and Dart projects from pubspec signals', async () => {
  await withProject({
    'pubspec.yaml': 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\ndev_dependencies:\n  flutter_test:\n    sdk: flutter\n',
    'test/app_test.dart': '',
  }, async (root: string) => {
    assert.equal((await detectDartProject(root))?.framework, 'flutter');
  });

  await withProject({
    'pubspec.yaml': 'name: package\ndev_dependencies:\n  test: ^1.0.0\n',
    'test/package_test.dart': '',
  }, async (root: string) => {
    assert.equal((await detectDartProject(root))?.framework, 'dart');
  });

  await withProject({
    'pubspec.yaml': 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\n',
  }, async (root: string) => {
    assert.equal((await detectDartProject(root))?.framework, 'flutter');
  });
});

test('lists Dart test files recursively using the test filename convention', async () => {
  await withProject({
    'pubspec.yaml': 'name: package\ndev_dependencies:\n  test: ^1.0.0\n',
    'test/unit_test.dart': '',
    'test/nested/other_test.dart': '',
    'test/helper.dart': '',
  }, async (root: string) => {
    assert.deepEqual(
      (await listDartTestFiles(join(root, 'test'))).map((file) => file.slice(root.length + 1)),
      [join('test', 'nested', 'other_test.dart'), join('test', 'unit_test.dart')],
    );
  });
});

test('builds fixed Dart and Flutter commands and rejects escaped test paths', async () => {
  await withProject({
    'pubspec.yaml': 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\n',
    'test/a_test.dart': '',
  }, async (root: string) => {
    const project = await detectDartProject(root);
    assert.ok(project);
    assert.deepEqual(await buildDartCommand(project, { filePath: 'test/a_test.dart', testName: 'has output' }), {
      executable: 'flutter',
      args: ['test', '--machine', join('test', 'a_test.dart'), '--plain-name', 'has output'],
    });
    await assert.rejects(buildDartCommand(project, { filePath: '../outside_test.dart' }), /inside the project test directory/);
  });

  await withProject({
    'pubspec.yaml': 'name: package\ndev_dependencies:\n  test: ^1.0.0\n',
    'test/a_test.dart': '',
  }, async (root: string) => {
    const project = await detectDartProject(root);
    assert.ok(project);
    assert.deepEqual(await buildDartCommand(project, { testName: 'has output' }), {
      executable: 'dart',
      args: ['test', '--reporter', 'json', '-N', 'has output'],
    });
  });
});

test('parses Dart JSON events and distinguishes assertions, setup errors, and timeouts', () => {
  const events = [
    { type: 'suite', suite: { id: 1, path: 'test/a_test.dart' } },
    { type: 'testStart', test: { id: 1, suiteID: 1, name: 'adds values', line: 2, url: 'test/a_test.dart' } },
    { type: 'error', testID: 1, isFailure: true, error: 'Expected 2, got 1' },
    { type: 'testDone', testID: 1, result: 'failure', skipped: false },
    { type: 'testStart', test: { id: 2, suiteID: 1, name: 'loading test/a_test.dart', line: 3, url: 'test/a_test.dart' } },
    { type: 'error', testID: 2, isFailure: false, error: 'Failed to load test file: compile error' },
    { type: 'testDone', testID: 2, result: 'error', skipped: false },
    { type: 'testStart', test: { id: 3, suiteID: 1, name: 'waits', line: 4, url: 'test/a_test.dart' } },
    { type: 'error', testID: 3, isFailure: false, error: 'Test timed out after 5 minutes' },
    { type: 'testDone', testID: 3, result: 'error', skipped: false },
    { type: 'done', success: false },
  ].map((event) => JSON.stringify(event)).join('\n');

  const result = parseDartJson(events);
  assert.equal(result.completed, true);
  assert.deepEqual(result.tests.map(({ name, status, failureKind, filePath, line }) => ({ name, status, failureKind, filePath, line })), [
    { name: 'adds values', status: 'failed', failureKind: 'assertion', filePath: 'test/a_test.dart', line: 2 },
    { name: 'loading test/a_test.dart', status: 'failed', failureKind: 'setup', filePath: 'test/a_test.dart', line: 3 },
    { name: 'waits', status: 'failed', failureKind: 'timeout', filePath: 'test/a_test.dart', line: 4 },
  ]);
});

test('normalizes runner file locations before test identity matching', () => {
  assert.equal(normalizeRunnerLocation('D:\\code\\app', 'file:///D:/code/app/test/has%20space_test.dart'), 'test/has space_test.dart');
  assert.equal(normalizeRunnerLocation('D:\\code\\app', 'D:\\code\\app\\test\\has%20space_test.dart'), 'test/has space_test.dart');
  assert.equal(normalizeRunnerLocation('D:\\code\\app', 'test\\has%20space_test.dart'), 'test/has space_test.dart');
});

test('marks a uniquely identified failing testWidgets case as an out-of-scope warning', async () => {
  await withProject({
    'pubspec.yaml': 'name: app\ndependencies:\n  flutter:\n    sdk: flutter\n',
    'test/widgets_test.dart': "void main() {\n  testWidgets('renders tile', (tester) async {});\n  test('calculates total', () {});\n}",
  }, async (root: string) => {
    const project = await detectDartProject(root);
    assert.ok(project);
    const tests: TestCaseResult[] = [{ name: 'Card renders tile', filePath: 'test/widgets_test.dart', line: 2, status: 'failed' }];
    const warnings = await markWidgetTests(project, tests);
    assert.equal(tests[0]!.outOfScope, true);
    assert.match(warnings[0], /Out-of-scope widget test failed/);
  });
});

test('Generic mode reports only exit-code results and enforces a timeout', async () => {
  assert.equal(DEFAULT_TEST_TIMEOUT_MS, 5 * 60 * 1000);
  const pass = await runGenericTests(process.cwd(), {
    executable: process.execPath,
    args: ['-e', 'process.exit(0)'],
    source: 'human-confirmed',
  });
  assert.equal(pass.tests[0].status, 'passed');
  assert.equal(pass.guarantees, 'reduced');
  assert.match(pass.warnings[0], /Reduced guarantees/);

  const fail = await runGenericTests(process.cwd(), {
    executable: process.execPath,
    args: ['-e', 'process.exit(3)'],
    source: 'human-confirmed',
  });
  assert.equal(fail.tests[0].status, 'failed');
  assert.equal(fail.tests[0].failureKind, 'unknown');

  const timeout = await runProcess({
    executable: process.execPath,
    args: ['-e', 'setTimeout(() => {}, 5000)'],
  }, process.cwd(), 50);
  assert.equal(timeout.timedOut, true);
});

test('launches commands without a shell and preserves metacharacters as data', async () => {
  const marker = '& echo this must stay an argument';
  const result = await runProcess({
    executable: process.execPath,
    args: ['-e', 'process.stdout.write(process.argv[1])', marker],
  }, process.cwd(), 5000);
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, marker);
});

test('classifies thrown runtime errors, and a later teardown error or a "timeout" word never overrides an assertion', () => {
  const events = [
    { type: 'suite', suite: { id: 1, path: 'test/a_test.dart' } },
    { type: 'testStart', test: { id: 1, suiteID: 1, name: 'stub', url: 'test/a_test.dart' } },
    { type: 'error', testID: 1, isFailure: false, error: "Unhandled UnimplementedError: not yet", stackTrace: 'package:app/value.dart 3:5  value\ntest/a_test.dart 4:9  main.<fn>' },
    { type: 'testDone', testID: 1, result: 'error', skipped: false },
    { type: 'testStart', test: { id: 2, suiteID: 1, name: 'assert then teardown', url: 'test/a_test.dart' } },
    { type: 'error', testID: 2, isFailure: true, error: 'Expected: timeout' },
    { type: 'error', testID: 2, isFailure: false, error: 'Bad state: teardown failed' },
    { type: 'testDone', testID: 2, result: 'failure', skipped: false },
  ].map((event) => JSON.stringify(event)).join('\n');
  const [stub, assertion] = parseDartJson(events).tests;
  assert.equal(stub.failureKind, 'runtime');
  assert.match(stub?.stackTrace ?? '', /^package:app\/value\.dart/);
  assert.equal(assertion.failureKind, 'assertion');
});

test('decides whether an exception originates in the target source file from the top stack frame', () => {
  assert.equal(exceptionOriginatesIn('package:app/value.dart 3:5  value\ntest/a_test.dart 4:9  main', 'lib/value.dart'), true);
  assert.equal(exceptionOriginatesIn('file:///D:/code/app/lib/Value.dart:3:5  value', 'lib/value.dart'), true);
  assert.equal(exceptionOriginatesIn('package:app/other.dart 3:5  other\npackage:app/value.dart 9:1  value', 'lib/value.dart'), false);
  assert.equal(exceptionOriginatesIn('test/a_test.dart 4:9  main.<fn>', 'lib/value.dart'), false);
  assert.equal(exceptionOriginatesIn(undefined, 'lib/value.dart'), false);
});

test('runner locations under a symlinked project root resolve to project-relative paths', async () => {
  const base = await mkdtemp(join(tmpdir(), 'mcp-symlink-root-'));
  const originalPath = process.env.PATH;
  try {
    const real = join(base, 'real');
    await mkdir(join(real, 'test'), { recursive: true });
    await writeFile(join(real, 'test', 'value_test.dart'), "void main() { test('value', () {}); }\n");
    const linked = join(base, 'linked');
    await symlink(real, linked, 'junction');
    // A fake `dart` on PATH reports the test file by its real path, as the Dart runner does.
    const url = pathToFileURL(join(await realpath(real), 'test', 'value_test.dart')).href;
    const events = [
      { type: 'testStart', test: { id: 1, name: 'value', line: 1, url } },
      { type: 'testDone', testID: 1, result: 'success', skipped: false },
      { type: 'done', success: true },
    ].map((event) => JSON.stringify(event)).join('\n');
    const bin = join(base, 'bin');
    await mkdir(bin);
    await writeFile(join(bin, 'dart.cjs'), `process.stdout.write(${JSON.stringify(events + '\n')});\n`);
    await writeFile(join(bin, 'dart'), `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/dart.cjs" "$@"\n`);
    await chmod(join(bin, 'dart'), 0o755);
    await writeFile(join(bin, 'dart.cmd'), `@"${process.execPath}" "%~dp0dart.cjs" %*\r\n`);
    process.env.PATH = `${bin}${delimiter}${originalPath ?? ''}`;

    const run = await runDartTests({ framework: 'dart', projectRoot: linked, testDirectory: join(linked, 'test') });
    assert.equal(run.exitCode, 0, JSON.stringify(run));
    assert.equal(run.tests[0]?.filePath, 'test/value_test.dart');
  } finally {
    process.env.PATH = originalPath;
    await rm(base, { recursive: true, force: true });
  }
});
