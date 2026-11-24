import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSession, getSessionStatus, loadSession } from '../src/sessionStore.ts';
import { confirms, declines } from './helpers.ts';
import { NeedsHumanInput } from '../src/humanDecision.ts';
import { configureSession, findRelatedTests, runBaseline, runtimeUnitNames } from '../src/discovery.ts';

test('runtime name cross-check excludes runner loading entries and widget tests', () => {
  assert.deepEqual(runtimeUnitNames([
    { name: 'loading D:/project/test/pass_test.dart', filePath: 'test/pass_test.dart', status: 'passed' },
    { name: 'passes', filePath: 'test/pass_test.dart', status: 'passed' },
    { name: 'renders', filePath: 'test/pass_test.dart', status: 'passed', outOfScope: true },
    { name: 'other', filePath: 'test/other_test.dart', status: 'passed' },
  ], 'test/pass_test.dart'), ['passes']);
});

async function project(files: Record<string, string>, action: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'mcp-discovery-'));
  try {
    for (const [path, contents] of Object.entries(files)) {
      const file = join(root, path);
      await mkdir(join(file, '..'), { recursive: true });
      await writeFile(file, contents);
    }
    await action(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const create = (root: string, hints: { languageHint?: string; frameworkHint?: string } = {}) => createSession(root, {
  title: 'Cart', requirements: 'New price behavior', targetPath: 'lib/cart.dart', ...hints,
});

test('Dart discovery infers config, excludes widgets, saves exact snapshots, and sets alter mode', async () => {
  await project({
    'pubspec.yaml': 'name: cart\ndependencies:\n  flutter:\n    sdk: flutter\n',
    'lib/cart.dart': 'int total() => 1;\n',
    'test/cart_test.dart': "group('cart', () {\r\n  test('totals', () {});\r\n  testWidgets('renders', (tester) {});\r\n});\r\n",
    'test/other_test.dart': "test('unrelated', () {});\n",
  }, async (root: string) => {
    const { identifier } = await create(root);
    const result = await findRelatedTests(root, identifier);
    assert.equal(result.configuration.framework, 'flutter');
    assert.equal(result.mode, 'alter');
    assert.deepEqual(result.relatedTests, [{ filePath: 'test/cart_test.dart', testNames: ['totals'] }]);
    const session = await loadSession(root, identifier);
    assert.equal(session.snapshots['test/cart_test.dart'], "group('cart', () {\r\n  test('totals', () {});\r\n  testWidgets('renders', (tester) {});\r\n});\r\n");
    assert.equal(session.state.phase, 'discover');
    assert.equal((await readFile(join(root, 'test/cart_test.dart'), 'utf8')), session.snapshots['test/cart_test.dart']);
  });
});

test('conflicting hints require a human answer and do not resolve silently', async () => {
  await project({
    'pubspec.yaml': 'name: cart\ndev_dependencies:\n  test: ^1.0.0\n',
    'lib/cart.dart': '', 'test/cart_test.dart': "test('works', () {});",
  }, async (root: string) => {
    const { identifier } = await create(root, { frameworkHint: 'Flutter' });
    const result = await findRelatedTests(root, identifier);
    assert.equal(result.configuration.status, 'ambiguous');
    await assert.rejects(runBaseline(root, identifier), /Discovery and configuration/);
    assert.deepEqual((await loadSession(root, identifier)).snapshots, {});
  });
});

test('Generic human configuration records a failing whole-suite baseline and advances to propose', async () => {
  await project({
    'lib/cart.dart': 'export const total = 1;\n',
    'test/cart.test.js': "import '../lib/cart.dart';\n",
  }, async (root: string) => {
    const { identifier } = await create(root);
    const initial = await findRelatedTests(root, identifier);
    assert.equal(initial.configuration.status, 'needs-input');
    await configureSession(root, {
      identifier, language: 'JavaScript', framework: 'node:test', testDirectory: 'test',
      baseCommand: { executable: process.execPath, args: ['-e', 'process.exit(2)'] },
    }, confirms());
    const scanned = await findRelatedTests(root, identifier);
    assert.equal(scanned.mode, 'alter');
    assert.equal(scanned.configuration.guarantees, 'reduced');
    const result = await runBaseline(root, identifier);
    assert.equal(result.currentPhase, 'propose');
    assert.equal(result.baseline.exitCode, 2);
    assert.equal(result.baseline.tests[0].status, 'failed');
    assert.equal((await getSessionStatus(root, identifier)).summary.phase, 'propose');
    await assert.rejects(runBaseline(root, identifier), /only allowed in discover/);
  });
});

test('new mode with no related unit tests and rejects external test directory', async () => {
  await project({
    'pubspec.yaml': 'name: cart\ndev_dependencies:\n  test: ^1.0.0\n',
    'lib/cart.dart': '', 'test/widget_test.dart': "testWidgets('renders', (tester) {});",
  }, async (root: string) => {
    const { identifier } = await create(root);
    assert.equal((await findRelatedTests(root, identifier)).mode, 'new');
    const outside = await mkdtemp(join(tmpdir(), 'mcp-outside-'));
    try {
      await symlink(outside, join(root, 'outside'), 'junction');
      await assert.rejects(configureSession(root, {
        identifier, language: 'JavaScript', framework: 'node:test', testDirectory: 'outside',
        baseCommand: { executable: process.execPath, args: [] },
      }, confirms()), /outside the project root/);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

test('a Generic base command is recorded only after the human confirms it by elicitation', async () => {
  await project({ 'lib/cart.dart': '', 'test/cart.test.js': '' }, async (root: string) => {
    const { identifier } = await create(root);
    const input = { identifier, language: 'JavaScript', framework: 'node:test', testDirectory: 'test', baseCommand: { executable: process.execPath, args: ['-e', 'process.exit(0)'] } };
    await assert.rejects(configureSession(root, input), (error: unknown) => error instanceof NeedsHumanInput && /process\.exit\(0\)/.test(JSON.stringify(error.result)));
    await assert.rejects(configureSession(root, input, declines()), /did not confirm/);
    assert.equal((await loadSession(root, identifier)).state.configuration.status, 'needs-input');
    await configureSession(root, input, confirms());
    assert.equal((await loadSession(root, identifier)).state.configuration.guarantees, 'reduced');
  });
});

test('framework flutter_test is the Flutter Full adapter and needs no human confirmation', async () => {
  await project({ 'lib/cart.dart': '', 'test/cart_test.dart': '' }, async (root: string) => {
    const { identifier } = await create(root);
    const result = await configureSession(root, { identifier, language: 'dart', framework: 'flutter_test', testDirectory: 'test', baseCommand: { executable: 'flutter', args: ['test'] } });
    assert.equal(result.configuration.framework, 'flutter');
    assert.equal(result.configuration.guarantees, 'full');
  });
});
