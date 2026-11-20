import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSession, loadSession } from '../src/sessionStore.ts';
import { findRelatedTests, runBaseline } from '../src/discovery.ts';

const root = resolve(fileURLToPath(new URL('../fixtures/flutter-adapter/', import.meta.url)));
const { identifier } = await createSession(root, {
  title: 'Discovery fixture', requirements: 'Verify a Flutter baseline and related tests.', targetPath: 'lib/pass.dart',
});

try {
  const discovered = await findRelatedTests(root, identifier);
  assert.equal(discovered.configuration.framework, 'flutter');
  assert.equal(discovered.mode, 'alter');
  assert.deepEqual(discovered.relatedTests.map((entry) => entry.filePath), ['test/pass_test.dart']);
  const baseline = await runBaseline(root, identifier);
  assert.equal(baseline.currentPhase, 'propose');
  assert.equal(baseline.baseline.framework, 'flutter');
  assert.equal(baseline.baseline.timedOut, false);
  assert.deepEqual(baseline.relatedTests[0].testNames, ['passes']);
  assert.ok(baseline.baseline.tests.some((entry) => entry.name.includes('fails an assertion') && entry.status === 'failed'));
  const session = await loadSession(root, identifier);
  assert.equal(session.snapshots['test/pass_test.dart'].includes("test('passes'"), true);
  console.log(JSON.stringify({ phase: session.state.phase, mode: session.state.mode, relatedTests: baseline.relatedTests, baselineExitCode: baseline.baseline.exitCode, resultCount: baseline.baseline.tests.length }, null, 2));
  console.log('PASS Milestone 3 Flutter discovery and whole-suite baseline');
} finally {
  await rm(resolve(root, 'test_sessions', `${identifier}.json`), { force: true });
}
