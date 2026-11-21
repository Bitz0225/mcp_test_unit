import { identifierSchema, loadSession, phaseError, saveSession } from '../sessionStore.js';
import { inconclusive, referenceImpacts } from '../testProtection.js';
import { unapprovedImpacts } from '../amendPlan.js';
import { active, changedTestDiff, fileFindings, referenceRun, rememberWarnings, requireApprovedSnapshots, result, runSuite, runTarget, targetResult } from './shared.js';

export async function verifyGreen(root: string, raw: unknown) {
  const { identifier } = identifierSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (session.state.phase !== 'green') throw phaseError(session, 'verify_green', 'green');
  requireApprovedSnapshots(session);
  const behavior = active(session);
  const findings = await fileFindings(root, session, 'green');
  const targetRun = session.state.configuration.guarantees === 'full' ? await runTarget(root, session) : undefined;
  const suite = await runSuite(root, session);
  rememberWarnings(session, suite);
  for (const finding of await fileFindings(root, session, 'green')) if (!findings.includes(finding)) findings.push(finding);
  if (targetRun && (inconclusive(targetRun) || targetResult(targetRun, behavior, true)?.status !== 'passed')) findings.push('The target test did not pass exactly once in the target run.');
  if (targetRun && targetResult(suite, behavior)?.status !== 'passed') findings.push('The target test did not pass exactly once in the whole-suite run.');
  if (inconclusive(suite)) findings.push('Whole-suite run was inconclusive; fix the runner and retry.');
  if (session.state.configuration.guarantees === 'reduced' && suite.exitCode !== 0) findings.push('Generic Green requires the whole suite to exit 0.');
  const impacts = !inconclusive(suite) && session.state.configuration.guarantees === 'full' ? referenceImpacts(referenceRun(session), suite, { filePath: behavior.filePath, name: behavior.test.name }) : [];
  const outstanding = behavior.kind === 'repair' ? session.state.behaviors.filter((item) => item.kind === 'repair' && item.status === 'pending') : [];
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
