import * as z from 'zod/v4';
import { loadSession, saveSession, type SessionRecord } from './sessionStore.js';
import { checkedTestFile, fileKey, type ReferenceImpact } from './testProtection.js';
import type { PlanBehavior } from './plan.js';
import { askConfirmation, type HandlerContext } from './humanDecision.js';

const amendmentTest = z.strictObject({ name: z.string().trim().min(1), input: z.string().trim().min(1), expectedOutcome: z.string().trim().min(1) });
const amendmentItem = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('add'), filePath: z.string().min(1), test: amendmentTest, reason: z.string().trim().min(1), requirementReference: z.string().trim().min(1) }),
  z.strictObject({ kind: z.enum(['modify', 'repair']), filePath: z.string().min(1), test: z.strictObject({ name: z.string().trim().min(1) }), reason: z.string().trim().min(1), requirementReference: z.string().trim().min(1) }),
]);
export const amendPlanInputSchema = z.object({
  identifier: z.string().regex(/^[a-z0-9_]+$/),
  behaviors: z.array(amendmentItem).min(1),
});

export interface PendingAmendment {
  returnPhase: 'ready' | 'red' | 'green' | 'refactor';
  proposed: PlanBehavior[];
  impactEvidence: ReferenceImpact[];
}

export const testIdentity = (filePath: string, name: string): string => `${fileKey(filePath)}\0${name}`;

export function unapprovedImpacts(impacts: ReferenceImpact[], pendingRepairs: { filePath: string; test: { name: string } }[]): string[] {
  const approved = new Set(pendingRepairs.map((item) => testIdentity(item.filePath, item.test.name)));
  return impacts.filter((impact) => impact.status !== 'failed' || !approved.has(testIdentity(impact.filePath, impact.name))).map((impact) => impact.reason);
}

export async function validateAmendment(root: string, session: SessionRecord, additions: PlanBehavior[], evidence: ReferenceImpact[]): Promise<string[]> {
  const issues: string[] = [];
  const configuration = session.state.configuration as { guarantees?: string; testDirectory?: string; testFileSuffix?: string };
  const existing = new Set((session.state.plan as PlanBehavior[]).map((item) => testIdentity(item.filePath, item.test.name)));
  const names = new Set((session.state.plan as PlanBehavior[]).filter((item) => item.kind === 'add').map((item) => item.test.name));
  const existingNames = new Set((session.state.relatedTests as { filePath: string; testNames: string[] }[] ?? []).flatMap((file) => file.testNames));
  const known = new Set((session.state.relatedTests as { filePath: string; testNames: string[] }[] ?? []).flatMap((file) => file.testNames.map((name) => testIdentity(file.filePath, name))));
  const reference = session.state.reference as { tests?: { filePath?: string; name: string }[] } | null;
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
    if (!path.toLowerCase().startsWith(`${directory.toLowerCase()}/`) || path.startsWith('/') || /^[a-z]:/i.test(path) || path.split('/').some((part) => !part || part === '.' || part === '..')) {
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

export async function amendPlan(root: string, raw: unknown, ctx?: HandlerContext): Promise<object> {
  const input = amendPlanInputSchema.parse(raw);
  const session = await loadSession(root, input.identifier);
  if (!['ready', 'red', 'green', 'refactor'].includes(session.state.phase)) throw new Error(`Session is in ${session.state.phase}. amend_plan is only allowed in ready, red, green, or refactor. Next: ${session.summary.nextStep}`);
  if (session.state.planLocked !== true) throw new Error('An approved plan is required before amendment.');
  const proposed: PlanBehavior[] = input.behaviors.map((item) => ({
    kind: item.kind, filePath: item.filePath, test: item.test, reason: item.reason,
    source: { type: 'amendment', requirementReference: item.requirementReference },
  }) as PlanBehavior);
  const evidence = (session.state.latestImpacts as ReferenceImpact[] | undefined) ?? [];
  const issues = await validateAmendment(root, session, proposed, evidence);
  const note = (session.state.configuration as { guarantees?: string }).guarantees === 'reduced' ? { note: 'Reduced guarantees: Generic mode has no per-test impact evidence or Path B repair.' } : {};
  if (issues.length) return { currentPhase: session.state.phase, nextStep: session.summary.nextStep, accepted: false, corrections: issues, ...note };
  const proposal = proposed.map((item) => `- ${item.kind} ${item.filePath} :: ${item.test.name} (${item.reason}; requirement: ${(item.source as { requirementReference: string }).requirementReference})`).join('\n');
  const impacted = evidence.map((impact) => `- ${impact.reason}`).join('\n');
  const confirmed = await askConfirmation(ctx, `The AI proposes a plan amendment (a separate approval decision follows):\n\n${proposal}${impacted ? `\n\nImpacted tests:\n${impacted}` : ''}`);
  if (!confirmed) return { currentPhase: session.state.phase, nextStep: session.summary.nextStep, accepted: false, humanConfirmed: false, guidance: 'The human did not confirm the amendment. Nothing was recorded. Revise the proposal or continue the current cycle.', ...note };
  session.state.amendment = { returnPhase: session.state.phase as PendingAmendment['returnPhase'], proposed, impactEvidence: evidence } satisfies PendingAmendment;
  session.state.phase = 'approval';
  await saveSession(root, input.identifier, session);
  return { currentPhase: session.summary.phase, nextStep: session.summary.nextStep, approvalView: { behaviors: [...session.state.plan as PlanBehavior[], ...proposed], impacted: evidence }, guidance: 'A second human decision through approve_plan is required before these changes take effect.', ...note };
}
