import { identifierSchema, loadSession, phaseError, saveSession } from '../sessionStore.js';
import { completeSession } from '../sessionCleanup.js';
import { widgetWarnings } from '../testRunner/widgets.js';
import { inconclusive, referenceImpacts } from '../testProtection.js';
import { unapprovedImpacts } from '../amendPlan.js';
import { testIdentity, snapshotKey } from '../paths.js';
import { active, currentSnapshot, fileFindings, referenceRun, rememberWarnings, requireApprovedSnapshots, result, runSuite, targetResult } from './shared.js';

export async function verifyRefactor(root: string, raw: unknown) {
  const { identifier } = identifierSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (session.state.phase !== 'refactor') throw phaseError(session, 'verify_refactor', 'refactor');
  requireApprovedSnapshots(session);
  const behavior = active(session);
  const findings = await fileFindings(root, session, 'refactor');
  const suite = await runSuite(root, session);
  rememberWarnings(session, suite);
  for (const finding of await fileFindings(root, session, 'refactor')) if (!findings.includes(finding)) findings.push(finding);
  if (session.state.configuration.guarantees === 'full' && targetResult(suite, behavior)?.status !== 'passed') findings.push('The target test did not pass exactly once in the whole-suite run.');
  if (inconclusive(suite)) findings.push('Whole-suite run was inconclusive; fix the runner and retry.');
  if (session.state.configuration.guarantees === 'reduced' && suite.exitCode !== 0) findings.push('Generic Refactor requires the whole suite to exit 0.');
  const impacts = !inconclusive(suite) && session.state.configuration.guarantees === 'full' ? referenceImpacts(referenceRun(session), suite) : [];
  const outstanding = behavior.kind === 'repair' ? session.state.behaviors.filter((item) => item.kind === 'repair' && item.status === 'pending') : [];
  const impacted = unapprovedImpacts(impacts, outstanding);
  session.state.latestImpacts = findings.length ? [] : impacts;
  if (findings.length || impacted.length) {
    await saveSession(root, identifier, session);
    return result(session, { advanced: false, ...(!findings.length && impacted.length ? { blocked: 'needs amend_plan' } : {}), impacted, findings, suite });
  }
  behavior.status = 'done';
  for (const [path, snapshot] of Object.entries(session.state.postRedSnapshots ?? {})) {
    if (snapshotKey(session.snapshots, path) === undefined) session.snapshots[path] = snapshot;
  }
  const boundKey = snapshotKey(session.snapshots, behavior.filePath) ?? behavior.filePath;
  const finalContent = await currentSnapshot(root, session, behavior.filePath);
  if (behavior.kind !== 'add') session.state.changedTestDiffs = [...(session.state.changedTestDiffs ?? []), { behaviorId: behavior.id, kind: behavior.kind, filePath: behavior.filePath, before: session.snapshots[boundKey] ?? null, after: finalContent }];
  session.snapshots[boundKey] = finalContent;
  if (behavior.kind === 'repair') {
    const evidence = session.state.repairEvidence ?? {};
    delete evidence[testIdentity(behavior.filePath, behavior.test.name)];
    session.state.repairEvidence = evidence;
    for (const paused of session.state.suspendedCycles ?? []) {
      if (paused.postRedSnapshots) {
        const key = snapshotKey(paused.postRedSnapshots, behavior.filePath) ?? behavior.filePath;
        paused.postRedSnapshots[key] = finalContent;
      }
    }
  }
  session.state.reference = suite;
  session.state.latestImpacts = [];
  session.state.activeBehaviorId = null;
  session.state.postRedSnapshots = null;
  const paused = session.state.suspendedCycles ?? [];
  const repairsFinished = behavior.kind === 'repair' && !session.state.behaviors.some((item) => item.kind === 'repair' && item.status === 'pending');
  const resume = repairsFinished ? paused.pop() : undefined;
  if (resume) {
    const original = session.state.behaviors.find((item) => item.id === resume.behaviorId);
    if (!original) throw new Error('Suspended behavior is missing from the approved plan.');
    original.status = 'active';
    session.state.activeBehaviorId = original.id;
    session.state.postRedSnapshots = resume.postRedSnapshots;
    session.state.writtenThisCycle = resume.writtenThisCycle;
    session.state.phase = resume.phase;
    session.state.suspendedCycles = paused;
  } else session.state.phase = session.state.behaviors.some((item) => item.status === 'pending') ? 'ready' : 'done';
  await saveSession(root, identifier, session);
  const baselineWarnings = widgetWarnings(session.state.baseline?.warnings ?? []);
  const completion = session.state.phase === 'done' ? await completeSession(root, identifier, session, [...baselineWarnings, ...session.state.outOfScopeWarnings]) : {};
  return result(session, { advanced: true, behavior, suite, ...completion });
}
