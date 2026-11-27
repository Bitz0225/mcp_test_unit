import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { reducedNote, type SessionRecord } from '../sessionStore.js';
import { runDartTests, runGenericTests } from '../testRunner/run.js';
import type { TestCaseResult, TestRunResult } from '../testRunner/types.js';
import { additionOnly, inconclusive, readTestSnapshot, referenceImpacts, unchanged, type Snapshot } from '../testProtection.js';
import { unapprovedImpacts } from '../amendPlan.js';
import type { Behavior, Snapshots } from '../sessionSchema.js';
import { supportedFramework, type DartProject } from '../testRunner/adapter.js';
import { widgetWarnings } from '../testRunner/widgets.js';
import { confirmedCommand } from '../discovery.js';
import { fileKey, snapshotKey } from '../paths.js';
import { readTargetSource } from '../targetSource.js';

// Helpers shared by the cycle tools (start_cycle, write_test_file, run_tests, verify_red/green/refactor).


/** Runner settings for a Full-mode session; configure_session and discovery only resolve Full mode for dart or flutter. */
function dartProject(root: string, session: SessionRecord): DartProject {
  const { framework, testDirectory } = session.state.configuration;
  return { framework: supportedFramework(framework), projectRoot: root, testDirectory: resolve(root, testDirectory ?? 'test') };
}

/** Whole-suite run that later runs are compared against; recorded by the discovery baseline. */
export function referenceRun(session: SessionRecord): TestRunResult {
  if (!session.state.reference) throw new Error('No reference run is recorded. Record the discovery baseline with run_tests first.');
  return session.state.reference;
}
const note = (session: SessionRecord) => reducedNote(session, 'Reduced guarantees: Generic mode uses whole-suite exit codes; Red cannot identify one failing test.');

export function active(session: SessionRecord): Behavior {
  const behavior = session.state.behaviors.find((item) => item.id === session.state.activeBehaviorId && item.status === 'active');
  if (!behavior) throw new Error('No active behavior. Call start_cycle after plan approval.');
  return behavior;
}

export async function sourceHash(root: string, path: string): Promise<string> {
  return createHash('sha256').update(await readTargetSource(root, path)).digest('hex');
}

export function tracked(session: SessionRecord): string[] {
  const paths = [...session.state.relatedTestFiles, ...session.state.behaviors.map((item) => item.filePath)];
  return [...new Map(paths.map((path) => [fileKey(path), path])).values()];
}

export function requireApprovedSnapshots(session: SessionRecord): void {
  for (const behavior of session.state.behaviors) {
    if (snapshotKey(session.snapshots, behavior.filePath) === undefined) {
      throw new Error('Approved plan lacks bound-file snapshots. Create a fresh session and approve its plan before starting or continuing a cycle.');
    }
  }
}

export async function currentSnapshot(root: string, session: SessionRecord, path: string): Promise<Snapshot> {
  return readTestSnapshot(root, session.state.configuration.testDirectory ?? 'test', path);
}

export async function fileFindings(root: string, session: SessionRecord, phase: 'red' | 'green' | 'refactor'): Promise<string[]> {
  const reference = phase === 'red' ? session.snapshots : session.state.postRedSnapshots;
  if (!reference) throw new Error('No Valid Red snapshot exists. Complete verify_red before this phase.');
  const current = active(session);
  const findings: string[] = [];
  for (const path of tracked(session)) {
    const key = snapshotKey(reference, path);
    if (key === undefined) continue;
    const before = reference[key] ?? null;
    const after = await currentSnapshot(root, session, path);
    if (phase !== 'red' && current.kind === 'repair' && fileKey(path) === fileKey(current.filePath)) continue;
    if (phase === 'red' && fileKey(path) === fileKey(current.filePath)) {
      if (current.kind === 'add' && !additionOnly(before, after)) findings.push(`Addition-only violation in ${path}: existing lines changed or disappeared.`);
    } else if (!unchanged(before, after)) findings.push(`Protected or locked test file changed: ${path}. Restore it before verification.`);
  }
  return findings;
}

export async function captureTracked(root: string, session: SessionRecord): Promise<Snapshots> {
  const result: Snapshots = {};
  for (const path of tracked(session)) result[path] = await currentSnapshot(root, session, path);
  return result;
}

export async function runSuite(root: string, session: SessionRecord): Promise<TestRunResult> {
  const configuration = session.state.configuration;
  if (configuration.guarantees === 'full') return runDartTests(dartProject(root, session));
  return runGenericTests(root, confirmedCommand(configuration));
}

export async function changedTestDiff(root: string, session: SessionRecord, behavior: Behavior): Promise<{ filePath: string; before: Snapshot; after: Snapshot }> {
  const key = snapshotKey(session.snapshots, behavior.filePath);
  return { filePath: behavior.filePath, before: key === undefined ? null : session.snapshots[key] ?? null, after: await currentSnapshot(root, session, behavior.filePath) };
}

export async function runTarget(root: string, session: SessionRecord): Promise<TestRunResult> {
  const configuration = session.state.configuration;
  if (configuration.guarantees !== 'full') throw new Error('Target runs are unavailable in Generic mode. Use scope suite.');
  const behavior = active(session);
  return runDartTests(dartProject(root, session), { filePath: behavior.filePath, testName: behavior.test.name });
}

export function targetResult(run: TestRunResult, behavior: Behavior, narrowed = false): TestCaseResult | undefined {
  if (narrowed && run.tests.filter((test) => !test.outOfScope && !/^loading\s/i.test(test.name)).length !== 1) return undefined;
  const matches = run.tests.filter((test) => !test.outOfScope && test.name === behavior.test.name && test.filePath && fileKey(test.filePath) === fileKey(behavior.filePath));
  return matches.length === 1 ? matches[0] : undefined;
}

/** Whole-suite completion and target checks shared by Green and Refactor. */
export function suiteFindings(session: SessionRecord, suite: TestRunResult, phase: 'green' | 'refactor'): string[] {
  const findings: string[] = [];
  if (session.state.configuration.guarantees === 'full' && targetResult(suite, active(session))?.status !== 'passed') {
    findings.push('The target test did not pass exactly once in the whole-suite run.');
  }
  if (inconclusive(suite)) findings.push('Whole-suite run was inconclusive; fix the runner and retry.');
  if (session.state.configuration.guarantees === 'reduced' && suite.exitCode !== 0) {
    findings.push(`Generic ${phase === 'green' ? 'Green' : 'Refactor'} requires the whole suite to exit 0.`);
  }
  return findings;
}

export function result<T extends object>(session: SessionRecord, extra: T) {
  return { currentPhase: session.state.phase, nextStep: session.summary.nextStep, ...extra, ...note(session) };
}
export function rememberWarnings(session: SessionRecord, run: TestRunResult): void {
  session.state.outOfScopeWarnings = [...new Set([...session.state.outOfScopeWarnings, ...widgetWarnings(run.warnings)])];
}

/**
 * Impact check of a whole-suite run against the reference (Full mode only). Records latestImpacts when the run has
 * no other findings, and returns the impacts that no pending approved repair covers.
 */
export function impactCheck(session: SessionRecord, behavior: Behavior, suite: TestRunResult, findings: string[], ownTest?: { filePath: string; name: string }): string[] {
  const full = session.state.configuration.guarantees === 'full';
  const impacts = !inconclusive(suite) && full ? referenceImpacts(referenceRun(session), suite, ownTest) : [];
  const outstanding = behavior.kind === 'repair'
    ? session.state.behaviors.filter((item) => item.kind === 'repair' && item.status === 'pending')
    : [];
  session.state.latestImpacts = findings.length ? [] : impacts;
  return unapprovedImpacts(impacts, outstanding);
}

/** Response fields for a Green or Refactor check that did not advance. */
export function notAdvanced(findings: string[], impacted: string[]) {
  return { advanced: false, ...(!findings.length && impacted.length ? { blocked: 'needs amend_plan' } : {}), impacted, findings };
}
