import { exceptionOriginatesIn } from './testRunner/origin.js';
import { createHash } from 'node:crypto';
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import * as z from 'zod/v4';
import { loadSession, saveSession, type SessionRecord } from './sessionStore.js';
import { completeSession } from './sessionCleanup.js';
import { runDartTests, runGenericTests } from './testRunner/run.js';
import type { TestRunResult } from './testRunner/types.js';
import { additionOnly, checkedTestFile, fileKey, inconclusive, readTestSnapshot, referenceImpacts, unchanged, type ReferenceImpact, type Snapshot } from './testProtection.js';
import type { PlanBehavior } from './plan.js';
import { testIdentity, unapprovedImpacts } from './amendPlan.js';

export const cycleInputSchema = z.object({ identifier: z.string().regex(/^[a-z0-9_]+$/) });
export const startCycleInputSchema = cycleInputSchema.extend({ behaviorId: z.string().regex(/^b[1-9]\d*$/).optional() });
export const writeTestInputSchema = cycleInputSchema.extend({ content: z.string() });
export const runTestsInputSchema = cycleInputSchema.extend({ scope: z.enum(['suite', 'target']).optional() });

type Behavior = PlanBehavior & { id: string; status: 'pending' | 'active' | 'suspended' | 'done' };
type SuspendedCycle = { behaviorId: string; phase: 'red' | 'green' | 'refactor'; postRedSnapshots: Record<string, Snapshot> | null; writtenThisCycle: boolean };
type Config = { status: string; guarantees?: 'full' | 'reduced'; framework?: string; testDirectory?: string; baseCommand?: { executable: string; args: string[] }; testFileSuffix?: string };
const config = (session: SessionRecord): Config => session.state.configuration as Config;
const behaviors = (session: SessionRecord): Behavior[] => session.state.behaviors as unknown as Behavior[];
const note = (session: SessionRecord): object => config(session).guarantees === 'reduced' ? { note: 'Reduced guarantees: Generic mode uses whole-suite exit codes; Red cannot identify one failing test.' } : {};
const phaseError = (session: SessionRecord, tool: string, allowed: string): Error => new Error(`Session is in ${session.state.phase}. ${tool} is only allowed in ${allowed}. Next: ${session.summary.nextStep}`);

function active(session: SessionRecord): Behavior {
  const behavior = behaviors(session).find((item) => item.id === session.state.activeBehaviorId && item.status === 'active');
  if (!behavior) throw new Error('No active behavior. Call start_cycle after plan approval.');
  return behavior;
}

async function sourceHash(root: string, path: string): Promise<string> {
  const project = await realpath(root);
  const target = await realpath(resolve(project, path));
  const from = relative(project.toLowerCase(), target.toLowerCase());
  if (isAbsolute(from) || from === '..' || from.startsWith(`..${sep}`)) throw new Error('Target source file resolves outside the project root.');
  return createHash('sha256').update(await readFile(target)).digest('hex');
}

function tracked(session: SessionRecord): string[] {
  const paths = [...session.state.relatedTestFiles, ...behaviors(session).map((item) => item.filePath)];
  return [...new Map(paths.map((path) => [fileKey(path), path])).values()];
}

function requireApprovedSnapshots(session: SessionRecord): void {
  for (const behavior of behaviors(session)) {
    if (!Object.keys(session.snapshots).some((path) => fileKey(path) === fileKey(behavior.filePath))) {
      throw new Error('Approved plan lacks bound-file snapshots. Create a fresh session and approve its plan before starting or continuing a cycle.');
    }
  }
}

async function currentSnapshot(root: string, session: SessionRecord, path: string): Promise<Snapshot> {
  return readTestSnapshot(root, config(session).testDirectory ?? 'test', path);
}

async function fileFindings(root: string, session: SessionRecord, phase: 'red' | 'green' | 'refactor'): Promise<string[]> {
  if (phase !== 'red' && !session.state.postRedSnapshots) throw new Error('No Valid Red snapshot exists. Complete verify_red before this phase.');
  const current = active(session);
  const reference = phase === 'red' ? session.snapshots : session.state.postRedSnapshots as Record<string, Snapshot>;
  const findings: string[] = [];
  for (const path of tracked(session)) {
    const key = Object.keys(reference).find((item) => fileKey(item) === fileKey(path));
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

async function captureTracked(root: string, session: SessionRecord): Promise<Record<string, Snapshot>> {
  const result: Record<string, Snapshot> = {};
  for (const path of tracked(session)) result[path] = await currentSnapshot(root, session, path);
  return result;
}

async function runSuite(root: string, session: SessionRecord): Promise<TestRunResult> {
  const configuration = config(session);
  if (configuration.guarantees === 'full') return runDartTests({ framework: configuration.framework as 'dart' | 'flutter', projectRoot: root, testDirectory: resolve(root, configuration.testDirectory ?? 'test') });
  return runGenericTests(root, { ...configuration.baseCommand!, source: 'human-confirmed' });
}

async function changedTestDiff(root: string, session: SessionRecord, behavior: Behavior): Promise<{ filePath: string; before: Snapshot; after: Snapshot }> {
  const key = Object.keys(session.snapshots).find((path) => fileKey(path) === fileKey(behavior.filePath));
  return { filePath: behavior.filePath, before: key === undefined ? null : session.snapshots[key] ?? null, after: await currentSnapshot(root, session, behavior.filePath) };
}

async function runTarget(root: string, session: SessionRecord): Promise<TestRunResult> {
  const configuration = config(session);
  if (configuration.guarantees !== 'full') throw new Error('Target runs are unavailable in Generic mode. Use scope suite.');
  const behavior = active(session);
  return runDartTests({ framework: configuration.framework as 'dart' | 'flutter', projectRoot: root, testDirectory: resolve(root, configuration.testDirectory ?? 'test') }, { filePath: behavior.filePath, testName: behavior.test.name });
}

function targetResult(run: TestRunResult, behavior: Behavior, narrowed = false): { status: string; failureKind?: string; stackTrace?: string } | undefined {
  if (narrowed && run.tests.filter((test) => !test.outOfScope && !/^loading\s/i.test(test.name)).length !== 1) return undefined;
  const matches = run.tests.filter((test) => !test.outOfScope && test.name === behavior.test.name && test.filePath && fileKey(test.filePath) === fileKey(behavior.filePath));
  return matches.length === 1 ? matches[0] : undefined;
}

function result(session: SessionRecord, extra: object): object { return { currentPhase: session.state.phase, nextStep: session.summary.nextStep, ...extra, ...note(session) }; }
function rememberWarnings(session: SessionRecord, run: TestRunResult): void {
  session.state.outOfScopeWarnings = [...new Set([...(session.state.outOfScopeWarnings as string[] ?? []), ...run.warnings.filter((warning) => warning.includes('Out-of-scope widget test'))])];
}

export async function startCycle(root: string, raw: unknown): Promise<object> {
  const { identifier, behaviorId } = startCycleInputSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (session.state.phase !== 'ready') throw phaseError(session, 'start_cycle', 'ready');
  if (session.state.planLocked !== true) throw new Error('The plan is not human-approved. Call approve_plan first.');
  if (config(session).status !== 'resolved' || !session.state.baseline || !session.state.reference) throw new Error('Discovery baseline and configuration are required before starting a cycle.');
  requireApprovedSnapshots(session);
  const pending = behaviors(session).filter((item) => item.status === 'pending');
  const suspended = (session.state.suspendedCycles as SuspendedCycle[] | undefined) ?? [];
  const available = suspended.length ? pending.filter((item) => item.kind === 'repair') : pending;
  const behavior = behaviorId ? available.find((item) => item.id === behaviorId) : available[0];
  if (!behavior) throw new Error(suspended.length ? 'A suspended cycle must finish its approved repair behaviors first. Select a pending repair ID.' : 'No pending behavior with that ID. Use an ID from get_status or the approved plan.');
  if (behavior.kind === 'repair') {
    const protectedFiles = suspended.at(-1)?.postRedSnapshots ?? session.snapshots;
    for (const path of tracked(session)) {
      const expected = Object.keys(protectedFiles).find((item) => fileKey(item) === fileKey(path));
      if (expected !== undefined && !unchanged(protectedFiles[expected] ?? null, await currentSnapshot(root, session, path))) {
        throw new Error(`Protected test file changed before repair: ${path}. Restore it before starting the repair.`);
      }
    }
    const key = testIdentity(behavior.filePath, behavior.test.name);
    if (!(session.state.repairEvidence as Record<string, ReferenceImpact> | undefined)?.[key]?.previouslyPassed) throw new Error('Repair lacks approved evidence that this test passed in the reference.');
    const suite = await runSuite(root, session);
    const matches = suite.tests.filter((test) => !test.outOfScope && test.filePath && testIdentity(test.filePath, test.name) === key);
    if (inconclusive(suite) || matches.length !== 1 || matches[0]?.status !== 'failed') throw new Error('Repair can start only when a fresh whole-suite run confirms that the named test still fails exactly once.');
  }
  session.state.sourceHash = await sourceHash(root, session.state.target.path);
  behavior.status = 'active';
  session.state.activeBehaviorId = behavior.id;
  session.state.writtenThisCycle = false;
  session.state.latestImpacts = [];
  session.state.postRedSnapshots = behavior.kind === 'repair' ? await captureTracked(root, session) : null;
  session.state.phase = behavior.kind === 'repair' ? 'green' : 'red';
  await saveSession(root, identifier, session);
  return result(session, { behavior });
}

export async function writeTestFile(root: string, raw: unknown): Promise<object> {
  const { identifier, content } = writeTestInputSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (session.state.phase !== 'red' && !(session.state.phase === 'green' && behaviors(session).find((item) => item.id === session.state.activeBehaviorId)?.kind === 'repair')) throw phaseError(session, 'write_test_file', 'red or an active repair in green');
  if (session.state.planLocked !== true) throw new Error('The plan is not human-approved. No test file was written.');
  requireApprovedSnapshots(session);
  const behavior = active(session);
  const directory = config(session).testDirectory ?? 'test';
  const snapshotKey = Object.keys(session.snapshots).find((path) => fileKey(path) === fileKey(behavior.filePath))!;
  const before = session.snapshots[snapshotKey];
  const configuration = config(session);
  if (configuration.guarantees === 'full' && !fileKey(behavior.filePath).endsWith('_test.dart')) throw new Error('Dart/Flutter writes require a *_test.dart bound file.');
  if (configuration.guarantees === 'reduced' && before === null && !session.state.relatedTestFiles.some((path) => fileKey(path) === fileKey(behavior.filePath)) && (!configuration.testFileSuffix || !fileKey(behavior.filePath).endsWith(configuration.testFileSuffix.toLowerCase()))) throw new Error('New Generic test file must match the confirmed testFileSuffix, or be a discovered test file.');
  const path = await checkedTestFile(root, directory, behavior.filePath, true);
  // An absent approval snapshot means the file did not exist. A file that appeared since was not written by this cycle and must not be overwritten.
  if (before === null && session.state.writtenThisCycle !== true && await lstat(path).then(() => true, () => false)) throw new Error(`${behavior.filePath} was absent at approval but exists now, and this cycle did not create it. It was not overwritten. Start a fresh session or amend the plan to bind the existing file.`);
  await writeFile(path, content, 'utf8');
  session.state.writtenThisCycle = true;
  await saveSession(root, identifier, session);
  return result(session, { filePath: behavior.filePath, bytesWritten: Buffer.byteLength(content, 'utf8') });
}

export async function runSessionTests(root: string, raw: unknown): Promise<object> {
  const { identifier, scope = 'suite' } = runTestsInputSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (!['red', 'green', 'refactor'].includes(session.state.phase)) throw phaseError(session, 'run_tests', 'red, green, or refactor');
  const run = scope === 'target' ? await runTarget(root, session) : await runSuite(root, session);
  return result(session, { scope, run });
}

export async function verifyRed(root: string, raw: unknown): Promise<object> {
  const { identifier } = cycleInputSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (session.state.phase !== 'red') throw phaseError(session, 'verify_red', 'red');
  requireApprovedSnapshots(session);
  const behavior = active(session);
  if (!session.state.writtenThisCycle) return result(session, { advanced: false, findings: ['Write the bound test file before verifying Red.'] });
  const findings = await fileFindings(root, session, 'red');
  if (await sourceHash(root, session.state.target.path) !== session.state.sourceHash) findings.push('The target source file changed during Red. Implementation belongs in Green. Restore it and rerun verify_red.');
  let run: TestRunResult | undefined;
  if (!findings.length) {
    if (config(session).guarantees === 'reduced') {
      const baseline = session.state.baseline as TestRunResult;
      if (baseline.exitCode !== 0) findings.push('Generic Red requires a passing baseline; this baseline failed.');
      else {
        run = await runSuite(root, session);
        if (inconclusive(run) || run.exitCode === 0) findings.push('Generic Red needs a failing whole-suite run after a passing baseline.');
      }
    } else {
      run = await runTarget(root, session);
      const target = targetResult(run, behavior, true);
      if (inconclusive(run) || !target) findings.push('Target test did not resolve to exactly one result, or the runner was inconclusive.');
      else if (target.status === 'passed') findings.push('Suspicious Red: the target test passed before implementation.');
      else if (target.status !== 'failed') findings.push(`Broken Red: the target test was ${target.status}, expected a failing test.`);
      else if (target.failureKind === 'runtime') {
        if (!exceptionOriginatesIn(target.stackTrace, session.state.target.path)) findings.push(`Broken Red: the target test failed with a runtime error that does not originate in the target source file ${session.state.target.path}. Fix the test or its setup so it fails by assertion or by an exception thrown from the target.`);
      } else if (target.failureKind !== 'assertion') findings.push(`Broken Red: target failure kind is ${target.failureKind ?? 'unknown'}, expected assertion or a runtime error thrown from the target source file.`);
    }
  }
  if (run) {
    for (const finding of await fileFindings(root, session, 'red')) if (!findings.includes(finding)) findings.push(finding);
    if (await sourceHash(root, session.state.target.path) !== session.state.sourceHash && !findings.some((finding) => finding.includes('Implementation belongs in Green'))) findings.push('The target source file changed during Red. Implementation belongs in Green. Restore it and rerun verify_red.');
  }
  if (findings.length) return result(session, { advanced: false, findings, ...(run ? { run } : {}) });
  session.state.postRedSnapshots = await captureTracked(root, session);
  session.state.phase = 'green';
  await saveSession(root, identifier, session);
  return result(session, { advanced: true, run, ...(behavior.kind === 'modify' ? { diff: { before: session.snapshots[behavior.filePath], after: (session.state.postRedSnapshots as Record<string, Snapshot>)[behavior.filePath] } } : {}) });
}

export async function verifyGreen(root: string, raw: unknown): Promise<object> {
  const { identifier } = cycleInputSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (session.state.phase !== 'green') throw phaseError(session, 'verify_green', 'green');
  requireApprovedSnapshots(session);
  const behavior = active(session);
  const findings = await fileFindings(root, session, 'green');
  const targetRun = config(session).guarantees === 'full' ? await runTarget(root, session) : undefined;
  const suite = await runSuite(root, session);
  rememberWarnings(session, suite);
  for (const finding of await fileFindings(root, session, 'green')) if (!findings.includes(finding)) findings.push(finding);
  if (targetRun && (inconclusive(targetRun) || targetResult(targetRun, behavior, true)?.status !== 'passed')) findings.push('The target test did not pass exactly once in the target run.');
  if (targetRun && targetResult(suite, behavior)?.status !== 'passed') findings.push('The target test did not pass exactly once in the whole-suite run.');
  if (inconclusive(suite)) findings.push('Whole-suite run was inconclusive; fix the runner and retry.');
  if (config(session).guarantees === 'reduced' && suite.exitCode !== 0) findings.push('Generic Green requires the whole suite to exit 0.');
  const impacts = !inconclusive(suite) && config(session).guarantees === 'full' ? referenceImpacts(session.state.reference as TestRunResult, suite, { filePath: behavior.filePath, name: behavior.test.name }) : [];
  const outstanding = behavior.kind === 'repair' ? behaviors(session).filter((item) => item.kind === 'repair' && item.status === 'pending') : [];
  const impacted = unapprovedImpacts(impacts, outstanding);
  session.state.latestImpacts = findings.length ? [] : impacts;
  if (findings.length || impacted.length) {
    await saveSession(root, identifier, session);
    return result(session, { advanced: false, ...(!findings.length && impacted.length ? { blocked: 'needs amend_plan' } : {}), impacted, findings, targetRun, suite });
  }
  session.state.phase = 'refactor';
  await saveSession(root, identifier, session);
  const diff = behavior.kind === 'add' ? undefined : await changedTestDiff(root, session, behavior);
  return result(session, { advanced: true, targetRun, suite, ...(diff ? { diff } : {}) });
}

export async function verifyRefactor(root: string, raw: unknown): Promise<object> {
  const { identifier } = cycleInputSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (session.state.phase !== 'refactor') throw phaseError(session, 'verify_refactor', 'refactor');
  requireApprovedSnapshots(session);
  const behavior = active(session);
  const findings = await fileFindings(root, session, 'refactor');
  const suite = await runSuite(root, session);
  rememberWarnings(session, suite);
  for (const finding of await fileFindings(root, session, 'refactor')) if (!findings.includes(finding)) findings.push(finding);
  if (config(session).guarantees === 'full' && targetResult(suite, behavior)?.status !== 'passed') findings.push('The target test did not pass exactly once in the whole-suite run.');
  if (inconclusive(suite)) findings.push('Whole-suite run was inconclusive; fix the runner and retry.');
  if (config(session).guarantees === 'reduced' && suite.exitCode !== 0) findings.push('Generic Refactor requires the whole suite to exit 0.');
  const impacts = !inconclusive(suite) && config(session).guarantees === 'full' ? referenceImpacts(session.state.reference as TestRunResult, suite) : [];
  const outstanding = behavior.kind === 'repair' ? behaviors(session).filter((item) => item.kind === 'repair' && item.status === 'pending') : [];
  const impacted = unapprovedImpacts(impacts, outstanding);
  session.state.latestImpacts = findings.length ? [] : impacts;
  if (findings.length || impacted.length) {
    await saveSession(root, identifier, session);
    return result(session, { advanced: false, ...(!findings.length && impacted.length ? { blocked: 'needs amend_plan' } : {}), impacted, findings, suite });
  }
  behavior.status = 'done';
  for (const [path, snapshot] of Object.entries(session.state.postRedSnapshots as Record<string, Snapshot>)) {
    if (!Object.keys(session.snapshots).some((key) => fileKey(key) === fileKey(path))) session.snapshots[path] = snapshot;
  }
  const snapshotKey = Object.keys(session.snapshots).find((path) => fileKey(path) === fileKey(behavior.filePath)) ?? behavior.filePath;
  const finalContent = await currentSnapshot(root, session, behavior.filePath);
  if (behavior.kind !== 'add') session.state.changedTestDiffs = [...((session.state.changedTestDiffs as object[] | undefined) ?? []), { behaviorId: behavior.id, kind: behavior.kind, filePath: behavior.filePath, before: session.snapshots[snapshotKey] ?? null, after: finalContent }];
  session.snapshots[snapshotKey] = finalContent;
  if (behavior.kind === 'repair') {
    const evidence = (session.state.repairEvidence as Record<string, ReferenceImpact> | undefined) ?? {};
    delete evidence[testIdentity(behavior.filePath, behavior.test.name)];
    session.state.repairEvidence = evidence;
    for (const paused of (session.state.suspendedCycles as SuspendedCycle[] | undefined) ?? []) {
      if (paused.postRedSnapshots) {
        const key = Object.keys(paused.postRedSnapshots).find((path) => fileKey(path) === fileKey(behavior.filePath)) ?? behavior.filePath;
        paused.postRedSnapshots[key] = session.snapshots[snapshotKey]!;
      }
    }
  }
  session.state.reference = suite;
  session.state.latestImpacts = [];
  session.state.activeBehaviorId = null;
  session.state.postRedSnapshots = null;
  const paused = (session.state.suspendedCycles as SuspendedCycle[] | undefined) ?? [];
  if (behavior.kind === 'repair' && !behaviors(session).some((item) => item.kind === 'repair' && item.status === 'pending') && paused.length) {
    const resume = paused.pop()!;
    const original = behaviors(session).find((item) => item.id === resume.behaviorId);
    if (!original) throw new Error('Suspended behavior is missing from the approved plan.');
    original.status = 'active';
    session.state.activeBehaviorId = original.id;
    session.state.postRedSnapshots = resume.postRedSnapshots;
    session.state.writtenThisCycle = resume.writtenThisCycle;
    session.state.phase = resume.phase;
    session.state.suspendedCycles = paused;
  } else session.state.phase = behaviors(session).some((item) => item.status === 'pending') ? 'ready' : 'done';
  await saveSession(root, identifier, session);
  const baselineWarnings = ((session.state.baseline as TestRunResult | null)?.warnings ?? []).filter((warning) => warning.includes('Out-of-scope widget test'));
  const completion = session.state.phase === 'done' ? await completeSession(root, identifier, session, [...baselineWarnings, ...(session.state.outOfScopeWarnings as string[])]) : {};
  return result(session, { advanced: true, behavior, suite, ...completion });
}
