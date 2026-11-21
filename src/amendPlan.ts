import * as z from 'zod/v4';
import { identifierSchema, loadSession, phaseError, reducedNote, saveSession, type SessionRecord } from './sessionStore.js';
import { checkedTestFile, readTestSnapshot } from './testProtection.js';
import { amendablePhaseSchema, planBehaviorSchema, type PlanBehavior, type ReferenceImpact } from './sessionSchema.js';
import { fileKey, isNormalizedPathUnder, testIdentity, snapshotKey } from './paths.js';
import { askConfirmation, type HandlerContext, type HumanDecision } from './humanDecision.js';
import { withId } from './plan.js';

const amendmentTest = z.strictObject({ name: z.string().trim().min(1), input: z.string().trim().min(1), expectedOutcome: z.string().trim().min(1) });
const amendmentItem = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('add'), filePath: z.string().min(1), test: amendmentTest, reason: z.string().trim().min(1), requirementReference: z.string().trim().min(1) }),
  z.strictObject({ kind: z.enum(['modify', 'repair']), filePath: z.string().min(1), test: z.strictObject({ name: z.string().trim().min(1) }), reason: z.string().trim().min(1), requirementReference: z.string().trim().min(1) }),
]);
export const amendPlanInputSchema = identifierSchema.extend({ behaviors: z.array(amendmentItem).min(1) });

export function unapprovedImpacts(impacts: ReferenceImpact[], pendingRepairs: { filePath: string; test: { name: string } }[]): string[] {
  const approved = new Set(pendingRepairs.map((item) => testIdentity(item.filePath, item.test.name)));
  return impacts.filter((impact) => impact.status !== 'failed' || !approved.has(testIdentity(impact.filePath, impact.name))).map((impact) => impact.reason);
}

export async function validateAmendment(root: string, session: SessionRecord, additions: PlanBehavior[], evidence: ReferenceImpact[]): Promise<string[]> {
  const issues: string[] = [];
  const configuration = session.state.configuration;
  const related = session.state.relatedTests ?? [];
  const existing = new Set(session.state.behaviors.map((item) => testIdentity(item.filePath, item.test.name)));
  const names = new Set(session.state.behaviors.filter((item) => item.kind === 'add').map((item) => item.test.name));
  const existingNames = new Set(related.flatMap((file) => file.testNames));
  const known = new Set(related.flatMap((file) => file.testNames.map((name) => testIdentity(file.filePath, name))));
  const reference = session.state.reference;
  for (const test of reference?.tests ?? []) if (test.filePath) {
    known.add(testIdentity(test.filePath, test.name));
    existingNames.add(test.name);
  }
  const seen = new Set<string>();
  if (!additions.length) issues.push('An amendment needs at least one new behavior.');
  for (const [index, behavior] of additions.entries()) {
    const label = `Behavior ${index + 1}`;
    if (behavior.id) issues.push(`${label} cannot choose an ID; the server assigns the next unused ID.`);
    if (behavior.source.type !== 'amendment' || !behavior.source.requirementReference.trim() || !behavior.reason?.trim()) issues.push(`${label} needs an amendment reason and requirement reference.`);
    const path = behavior.filePath.replace(/\\/g, '/');
    const directory = (configuration.testDirectory ?? 'test').replace(/\\/g, '/').replace(/\/$/, '');
    if (!isNormalizedPathUnder(path, directory)) {
      issues.push(`${label} filePath must be a normalized relative path inside ${directory}.`);
      continue;
    }
    try { await checkedTestFile(root, directory, path); }
    catch (error) { issues.push(`${label}: ${error instanceof Error ? error.message : String(error)}`); }
    if (configuration.guarantees === 'full' && !fileKey(path).endsWith('_test.dart')) issues.push(`${label} Dart test file must end in _test.dart.`);
    if (configuration.guarantees === 'reduced' && behavior.kind === 'add' && !known.has(testIdentity(path, behavior.test.name)) && !session.state.relatedTestFiles.some((file) => fileKey(file) === fileKey(path)) && (!configuration.testFileSuffix || !fileKey(path).endsWith(configuration.testFileSuffix.toLowerCase()))) issues.push(`${label} new Generic test file must match testFileSuffix.`);
    const key = testIdentity(path, behavior.test.name);
    if (seen.has(key) || existing.has(key)) issues.push(`${label} duplicates an approved or proposed behavior for the same test.`);
    seen.add(key);
    if (behavior.kind === 'add') {
      if (!behavior.test.name.trim() || !behavior.test.input.trim() || !behavior.test.expectedOutcome.trim()) issues.push(`${label} needs a concrete test name, input, and expected outcome.`);
      if (names.has(behavior.test.name) || existingNames.has(behavior.test.name) || known.has(key)) issues.push(`${label} add test name is already used.`);
      names.add(behavior.test.name);
    } else if (behavior.kind === 'modify') {
      if (!known.has(key)) issues.push(`${label} modify must identify a discovered or reference test.`);
    } else {
      if (configuration.guarantees !== 'full') issues.push(`${label} repair requires Full adapter per-test evidence.`);
      if (!['green', 'refactor'].includes(session.state.phase) && session.state.phase !== 'approval') issues.push(`${label} repair requires a blocked Green or Refactor cycle.`);
      if (!evidence.some((impact) => impact.previouslyPassed && impact.status === 'failed' && testIdentity(impact.filePath, impact.name) === key)) issues.push(`${label} repair must identify a previously passing, now failing test from the latest impact check.`);
    }
  }
  return issues;
}

export async function amendPlan(root: string, raw: unknown, ctx?: HandlerContext) {
  const input = amendPlanInputSchema.parse(raw);
  const session = await loadSession(root, input.identifier);
  const returnPhase = amendablePhaseSchema.safeParse(session.state.phase);
  if (!returnPhase.success) throw phaseError(session, 'amend_plan', 'ready, red, green, or refactor');
  if (session.state.planLocked !== true) throw new Error('An approved plan is required before amendment.');
  const proposed: PlanBehavior[] = input.behaviors.map(({ requirementReference, ...item }) => planBehaviorSchema.parse({
    ...item, source: { type: 'amendment', requirementReference },
  }));
  const evidence = session.state.latestImpacts ?? [];
  const issues = await validateAmendment(root, session, proposed, evidence);
  const note = reducedNote(session, 'Reduced guarantees: Generic mode has no per-test impact evidence or Path B repair.');
  if (issues.length) return { currentPhase: session.state.phase, nextStep: session.summary.nextStep, accepted: false, corrections: issues, ...note };
  const proposal = proposed.map((item) => `- ${item.kind} ${item.filePath} :: ${item.test.name} (${item.reason}; requirement: ${'requirementReference' in item.source ? item.source.requirementReference : ''})`).join('\n');
  const impacted = evidence.map((impact) => `- ${impact.reason}`).join('\n');
  const confirmed = await askConfirmation(ctx, `The AI proposes a plan amendment (a separate approval decision follows):\n\n${proposal}${impacted ? `\n\nImpacted tests:\n${impacted}` : ''}`);
  if (!confirmed) return { currentPhase: session.state.phase, nextStep: session.summary.nextStep, accepted: false, humanConfirmed: false, guidance: 'The human did not confirm the amendment. Nothing was recorded. Revise the proposal or continue the current cycle.', ...note };
  session.state.amendment = { returnPhase: returnPhase.data, proposed, impactEvidence: evidence };
  session.state.phase = 'approval';
  await saveSession(root, input.identifier, session);
  return { currentPhase: session.summary.phase, nextStep: session.summary.nextStep, approvalView: { behaviors: [...session.state.behaviors.map(({ status: _status, ...behavior }) => behavior), ...proposed], impacted: evidence }, guidance: 'A second human decision through approve_plan is required before these changes take effect.', ...note };
}

/**
 * Records the human's decision on a pending amendment. Approval appends the behaviors with the next unused IDs,
 * snapshots newly bound files, and suspends the interrupted cycle when a repair must run first.
 */
export async function decideAmendment(root: string, identifier: string, session: SessionRecord, human: HumanDecision) {
  const amendment = session.state.amendment;
  if (!amendment) throw new Error('Internal error: no pending amendment to decide.');
  const { decision } = human;
  if (decision === 'reject') {
    session.state.phase = amendment.returnPhase;
    session.state.amendment = null;
  } else {
    const prefix = session.state.behaviors;
    const additions = amendment.proposed;
    const corrections = await validateAmendment(root, session, additions, amendment.impactEvidence);
    if (corrections.length) return {
      error: 'The amendment needs corrections.', corrections, currentPhase: 'approval',
      nextStep: 'Ask the human to reject the amendment, then submit a corrected one with amend_plan.',
      ...reducedNote(session, 'Reduced guarantees: Generic test names are checked in saved file text; per-test impact cannot be proven.'),
    };
    const snapshots = { ...session.snapshots };
    const directory = session.state.configuration.testDirectory ?? 'test';
    for (const behavior of additions) {
      if (snapshotKey(snapshots, behavior.filePath) !== undefined) continue;
      snapshots[behavior.filePath] = await readTestSnapshot(root, directory, behavior.filePath);
    }
    const nextId = Math.max(0, ...prefix.map((item) => Number(item.id.slice(1)) || 0));
    const approved = additions.map((item, index) => withId(item, `b${nextId + index + 1}`));
    session.snapshots = snapshots;
    session.state.behaviors.push(...approved.map((item) => ({ ...item, status: 'pending' as const })));
    const repairEvidence = session.state.repairEvidence ?? {};
    for (const behavior of approved) {
      if (behavior.kind !== 'repair') continue;
      const key = testIdentity(behavior.filePath, behavior.test.name);
      const evidence = amendment.impactEvidence.find((impact) => testIdentity(impact.filePath, impact.name) === key);
      if (evidence) repairEvidence[key] = evidence;
    }
    session.state.repairEvidence = repairEvidence;
    if (amendment.returnPhase !== 'ready' && approved.some((item) => item.kind === 'repair')) {
      const behaviorId = session.state.activeBehaviorId;
      if (!behaviorId) throw new Error('Internal error: a repair amendment returned to a cycle with no active behavior.');
      const suspended = session.state.suspendedCycles ?? [];
      suspended.push({
        behaviorId,
        phase: amendment.returnPhase,
        postRedSnapshots: session.state.postRedSnapshots ?? null,
        writtenThisCycle: session.state.writtenThisCycle ?? false,
      });
      const current = session.state.behaviors.find((item) => item.id === behaviorId);
      if (current) current.status = 'suspended';
      session.state.suspendedCycles = suspended;
      session.state.activeBehaviorId = null;
      session.state.postRedSnapshots = null;
      session.state.phase = 'ready';
    } else session.state.phase = amendment.returnPhase;
    session.state.amendment = null;
  }
  session.state.approval = { decision, ...(human.comment ? { comment: human.comment } : {}) };
  await saveSession(root, identifier, session);
  return {
    currentPhase: session.summary.phase, nextStep: session.summary.nextStep,
    decision, ...(human.comment ? { comment: human.comment } : {}),
    behaviors: session.state.behaviors,
    ...reducedNote(session, 'Reduced guarantees: Generic test names are checked in saved file text; per-test impact cannot be proven.'),
  };
}
