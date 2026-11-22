import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestCaseResult, TestRunResult } from '../src/testRunner/types.ts';
import { additionOnly, checkedTestFile, compareReference, readTestSnapshot, unchanged } from '../src/testProtection.ts';
import { fileKey } from '../src/paths.ts';

test('addition-only compares normalized lines and rejects edits or deletions', () => {
  assert.equal(additionOnly('one\r\ntwo\r\n', 'one\ninserted\ntwo\n'), true);
  assert.equal(additionOnly('one\n', 'one\nadded\n'), true);
  assert.equal(additionOnly('one\ntwo\n', 'one\nchanged\n'), false);
  assert.equal(additionOnly(null, 'new\n'), true);
  assert.equal(unchanged('a\r\nb\r\n', 'a\nb\n'), true);
  assert.equal(unchanged(null, ''), false);
  assert.equal(fileKey('file:///D:/code/a%20project/test/value_test.dart').endsWith('/test/value_test.dart'), true);
});

test('bound test paths reject traversal and symlinks; missing files have absent snapshots', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mcp-protection-'));
  try {
    await mkdir(join(root, 'test'));
    await assert.rejects(checkedTestFile(root, 'test', '../outside.test.js'), /normalized relative path/);
    await assert.rejects(checkedTestFile(root, 'test', 'lib/value.test.js'), /outside the configured test directory/);
    assert.equal(await readTestSnapshot(root, 'test', 'test/new/deep/value.test.js'), null);
    await mkdir(join(root, 'outside'));
    try {
      await symlink(join(root, 'outside'), join(root, 'test', 'link'), 'junction');
      await assert.rejects(checkedTestFile(root, 'test', 'test/link/value.test.js', true), /not a regular directory/);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    }
    await writeFile(join(root, 'test', 'existing.test.js'), 'test');
    assert.equal(await readTestSnapshot(root, 'test', 'test/existing.test.js'), 'test');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('reference comparison ignores pre-existing failure and catches new failure, skip, and disappearance', () => {
  const item = (name: string, status: TestCaseResult['status']): TestCaseResult => ({ filePath: 'test/case_test.dart', name, status });
  const run = (tests: TestCaseResult[]): TestRunResult => ({ framework: 'dart', guarantees: 'full', exitCode: 1, timedOut: false, durationMs: 0, tests, errors: [], warnings: [] });
  const prior = run([item('passing', 'passed'), item('old failure', 'failed'), item('skipped', 'skipped')]);
  const now = run([item('passing', 'skipped'), item('old failure', 'failed'), item('new failure', 'failed')]);
  assert.deepEqual(compareReference(prior, now), [
    'passing: previously passed, now skipped',
    'new failure: new failing test',
  ]);
  assert.deepEqual(compareReference(prior, run([item('old failure', 'failed')])), ['passing: previously passed, now missing']);
  assert.deepEqual(compareReference(prior, run([...prior.tests, { ...item('widget', 'failed'), outOfScope: true }])), []);
  assert.deepEqual(compareReference(prior, run([...prior.tests, { filePath: 'test/other_test.dart', name: 'active', status: 'failed' }]), { filePath: 'test/active_test.dart', name: 'active' }), ['active: new failing test']);
});

test('a leading byte-order mark is not a content change', () => {
  assert.equal(unchanged('\uFEFFone\n', 'one\n'), true);
  assert.equal(additionOnly('\uFEFFone\n', 'one\ntwo\n'), true);
  assert.equal(additionOnly('one\n', '\uFEFFone\ntwo\n'), true);
});

test('bound test paths with a colon, wildcard, trailing dot or trailing space are refused', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mcp-protect-'));
  try {
    await mkdir(join(root, 'test'));
    for (const bad of ['test/a_test.dart:stream', 'test/a_test.dart.', 'test/a_test.dart ', 'test/a*_test.dart', 'test/c:/a_test.dart']) {
      await assert.rejects(checkedTestFile(root, 'test', bad), /not allowed/, bad);
    }
    assert.ok(await checkedTestFile(root, 'test', 'test/a_test.dart'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
