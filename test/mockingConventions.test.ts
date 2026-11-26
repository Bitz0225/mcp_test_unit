import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { mockingConventions, scanSnapshots } from '../src/mockingConventions.ts';
import { readDevDependencies } from '../src/testRunner/adapter.ts';

const mockito = "import 'package:mockito/mockito.dart';\n@GenerateMocks([Repo])\nclass MockRepo extends Mock implements Repo {}\n";
const mocktail = "import 'package:mocktail/mocktail.dart';\nclass FakeUser extends Fake implements User {}\nclass MockApi extends Mock implements Api {}\n";

test('mockito, mocktail, both and neither are found in related snapshots, sorted', () => {
  const snapshots = { 'test/b_test.dart': mocktail, 'test/a_test.dart': mockito, 'test/c_test.dart': 'void main() {}', 'test/d_test.dart': mockito + mocktail };
  const result = scanSnapshots(snapshots, ['test/d_test.dart', 'test/c_test.dart', 'test/b_test.dart', 'test/a_test.dart']);
  assert.deepEqual(result.map((file) => [file.filePath, file.packages, file.mockClasses, file.fakeClasses, file.generatedMocks]), [
    ['test/a_test.dart', ['mockito'], ['MockRepo'], [], true],
    ['test/b_test.dart', ['mocktail'], ['MockApi'], ['FakeUser'], false],
    ['test/c_test.dart', [], [], [], false],
    ['test/d_test.dart', ['mockito', 'mocktail'], ['MockApi', 'MockRepo'], ['FakeUser'], true],
  ]);
});

test('lookup ignores path case and CRLF; absent, missing and commented-out content is skipped', () => {
  const snapshots = { 'Test/A_test.dart': mockito.replace(/\n/g, '\r\n'), 'test/gone_test.dart': null, 'test/c_test.dart': "// import 'package:mockito/mockito.dart';\n" };
  const result = scanSnapshots(snapshots, ['test/a_test.dart', 'test/gone_test.dart', 'test/missing_test.dart', 'test/c_test.dart']);
  assert.deepEqual(result.map((file) => [file.filePath, file.packages]), [['test/a_test.dart', ['mockito']], ['test/c_test.dart', []]]);
});

test('an empty snapshot set gives an empty list, and the answer is repeatable', () => {
  assert.deepEqual(scanSnapshots({}, []), []);
  assert.deepEqual(scanSnapshots({ 'test/a_test.dart': mockito }, ['test/a_test.dart']), scanSnapshots({ 'test/a_test.dart': mockito }, ['test/a_test.dart']));
});

test('declared packages come from pubspec dev_dependencies, or unknown when it cannot be read', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mcp-mocking-'));
  try {
    assert.equal((await mockingConventions(root, {}, [])).declaredPackages, 'unknown');
    assert.equal(await readDevDependencies(root), null);
    await writeFile(join(root, 'pubspec.yaml'), 'name: app\r\ndependencies:\r\n  mockito: ^5.0.0\r\ndev_dependencies:\r\n  test: ^1.0.0\r\n  mocktail: ^1.0.0\r\n  build_runner: any\r\n\r\nflutter:\r\n  uses-material-design: true\r\n');
    assert.deepEqual(await readDevDependencies(root), ['build_runner', 'mocktail', 'test']);
    assert.deepEqual((await mockingConventions(root, {}, [])).declaredPackages, ['mocktail']);
    await writeFile(join(root, 'pubspec.yaml'), 'name: app\ndev_dependencies:\n  test: ^1.0.0\n');
    assert.deepEqual((await mockingConventions(root, {}, [])).declaredPackages, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
