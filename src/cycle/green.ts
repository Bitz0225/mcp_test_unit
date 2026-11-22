import { identifierSchema, loadSession, phaseError, saveSession } from '../sessionStore.js';
import { inconclusive } from '../testProtection.js';
import { active, changedTestDiff, fileFindings, impactCheck, notAdvanced, rememberWarnings, requireApprovedSnapshots, result, runSuite, runTarget, targetResult } from './shared.js';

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
  const impacted = impactCheck(session, behavior, suite, findings, { filePath: behavior.filePath, name: behavior.test.name });
  if (findings.length || impacted.length) {
    await saveSession(root, identifier, session);
    return result(session, { ...notAdvanced(findings, impacted), targetRun, suite });
  }
  session.state.phase = 'refactor';
  await saveSession(root, identifier, session);
  const diff = behavior.kind === 'add' ? undefined : await changedTestDiff(root, session, behavior);
  return result(session, { advanced: true, targetRun, suite, ...(diff ? { diff } : {}) });
}
