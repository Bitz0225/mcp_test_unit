import assert from 'node:assert/strict';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDartTests } from '../src/testRunner/run.ts';
import { detectDartProject } from '../src/testRunner/adapter.ts';

const repositoryRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const fixtureRoot = resolve(repositoryRoot, 'fixtures/flutter-adapter');
const project = await detectDartProject(fixtureRoot);
assert.equal(project?.framework, 'flutter', 'Fixture should be detected as a Flutter project.');

const cases = [
  { file: 'test/pass_test.dart', name: 'passes', status: 'passed' },
  { file: 'test/assertion_test.dart', name: 'fails an assertion', status: 'failed', failureKind: 'assertion' },
  { file: 'test/setup_error_test.dart', name: 'compile error', status: 'failed', failureKind: 'setup' },
];

let failed = false;
for (const testCase of cases) {
  const result = await runDartTests(project, { filePath: testCase.file });
  const actual = testCase.failureKind === 'setup'
    ? result.tests.find((test) => test.failureKind === 'setup')
    : result.tests.find((test) => test.name.includes(testCase.name));
  const report = {
    case: testCase.file,
    framework: result.framework,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    tests: result.tests,
    errors: result.errors,
    warnings: result.warnings,
  };
  console.log(JSON.stringify(report, null, 2));

  try {
    assert.equal(result.framework, 'flutter');
    assert.equal(result.timedOut, false);
    assert.ok(actual, `Expected ${testCase.failureKind ?? 'test'} result for "${testCase.name}".`);
    assert.equal(actual.status, testCase.status);
    if (testCase.failureKind) assert.equal(actual.failureKind, testCase.failureKind);
    if (!testCase.failureKind) assert.equal(result.exitCode, 0);
    else assert.notEqual(result.exitCode, 0);
    console.log(`PASS ${testCase.file}`);
  } catch (error) {
    failed = true;
    console.error(`FAIL ${testCase.file}: ${error.message}`);
  }
}

if (failed) process.exitCode = 1;
else console.log('Flutter adapter verification passed: pass, assertion, and setup-error cases classified.');
