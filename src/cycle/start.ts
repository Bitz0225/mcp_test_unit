import * as z from 'zod/v4';
import { identifierSchema, loadSession, phaseError, saveSession } from '../sessionStore.js';
import { inconclusive, unchanged } from '../testProtection.js';
import type { SuspendedCycle } from '../sessionSchema.js';
import { testIdentity, snapshotKey } from '../paths.js';
import { captureTracked, currentSnapshot, requireApprovedSnapshots, result, runSuite, sourceHash, tracked } from './shared.js';

export const startCycleInputSchema = identifierSchema.extend({ behaviorId: z.string().regex(/^b[1-9]\d*$/).optional() });

export async function startCycle(root: string, raw: unknown) {
  const { identifier, behaviorId } = startCycleInputSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (session.state.phase !== 'ready') throw phaseError(session, 'start_cycle', 'ready');
  if (session.state.planLocked !== true) throw new Error('The plan is not human-approved. Call approve_plan first.');
  if (session.state.configuration.status !== 'resolved' || !session.state.baseline || !session.state.reference) throw new Error('Discovery baseline and configuration are required before starting a cycle.');
  requireApprovedSnapshots(session);
  const pending = session.state.behaviors.filter((item) => item.status === 'pending');
  const suspended: SuspendedCycle[] = session.state.suspendedCycles ?? [];
  const available = suspended.length ? pending.filter((item) => item.kind === 'repair') : pending;
  const behavior = behaviorId ? available.find((item) => item.id === behaviorId) : available[0];
  if (!behavior) throw new Error(suspended.length ? 'A suspended cycle must finish its approved repair behaviors first. Select a pending repair ID.' : 'No pending behavior with that ID. Use an ID from get_status or the approved plan.');
  if (behavior.kind === 'repair') {
    const protectedFiles = suspended.at(-1)?.postRedSnapshots ?? session.snapshots;
    for (const path of tracked(session)) {
      const expected = snapshotKey(protectedFiles, path);
      if (expected !== undefined && !unchanged(protectedFiles[expected] ?? null, await currentSnapshot(root, session, path))) {
        throw new Error(`Protected test file changed before repair: ${path}. Restore it before starting the repair.`);
      }
    }
    const key = testIdentity(behavior.filePath, behavior.test.name);
    if (!session.state.repairEvidence?.[key]?.previouslyPassed) throw new Error('Repair lacks approved evidence that this test passed in the reference.');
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
