import { identifierSchema, loadSession, phaseError, saveSession } from '../sessionStore.js';
import { exceptionOriginatesIn } from '../testRunner/origin.js';
import type { TestRunResult } from '../testRunner/types.js';
import { inconclusive } from '../testProtection.js';
import { active, captureTracked, fileFindings, requireApprovedSnapshots, result, runSuite, runTarget, sourceHash, targetResult } from './shared.js';

export async function verifyRed(root: string, raw: unknown) {
  const { identifier } = identifierSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (session.state.phase !== 'red') throw phaseError(session, 'verify_red', 'red');
  requireApprovedSnapshots(session);
  const behavior = active(session);
  if (!session.state.writtenThisCycle) return result(session, { advanced: false, findings: ['Write the bound test file before verifying Red.'] });
  const findings = await fileFindings(root, session, 'red');
  if (await sourceHash(root, session.state.target.path) !== session.state.sourceHash) findings.push('The target source file changed during Red. Implementation belongs in Green. Restore it and rerun verify_red.');
  let run: TestRunResult | undefined;
  if (!findings.length) {
    if (session.state.configuration.guarantees === 'reduced') {
      if (session.state.baseline?.exitCode !== 0) findings.push('Generic Red requires a passing baseline; this baseline failed.');
      else {
        run = await runSuite(root, session);
        if (inconclusive(run) || run.exitCode === 0) findings.push('Generic Red needs a failing whole-suite run after a passing baseline.');
      }
    } else {
      run = await runTarget(root, session);
      const target = targetResult(run, behavior, true);
      if (inconclusive(run) || !target) findings.push('Target test did not resolve to exactly one result, or the runner was inconclusive.');
      else if (behavior.kind === 'add' && behavior.guard) {
        // Approved guard test: it protects a rule the code already meets, so Red must pass instead of fail.
        if (target.status !== 'passed') findings.push(`Guard test must pass on the current code; it was ${target.status}${target.failureKind ? ` (${target.failureKind})` : ''}. Fix the test, or ask the human to reject the plan if the rule is not met yet.`);
      } else if (target.status === 'passed') findings.push('Suspicious Red: the target test passed before implementation.');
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
  const postRed = await captureTracked(root, session);
  session.state.postRedSnapshots = postRed;
  session.state.phase = 'green';
  await saveSession(root, identifier, session);
  return result(session, { advanced: true, run, ...(behavior.kind === 'modify' ? { diff: { before: session.snapshots[behavior.filePath], after: postRed[behavior.filePath] } } : {}) });
}
