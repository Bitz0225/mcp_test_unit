import { identifierSchema, loadSession, phaseError, reducedNote, saveSession, NAMES_NOTE, type SessionRecord } from './sessionStore.js';
import { selectStandards } from './standardsCatalog.js';
import { fileKey, isNormalizedPathUnder, testIdentity, snapshotKey } from './paths.js';
import type { CoverageReport, PlanBehavior } from './sessionSchema.js';
import { completeSession } from './sessionCleanup.js';
import { widgetWarnings } from './testRunner/widgets.js';
import { readTestSnapshot } from './testProtection.js';
import { askApproval, askCoverageDecision, type HandlerContext, type HumanDecision } from './humanDecision.js';

export type { PlanBehavior };

type ProposedTest = CoverageReport['requirementTests'][number];

export function validateEditedPlan(report: CoverageReport | null, plan: PlanBehavior[], relatedTests: { filePath: string; testNames: string[] }[], tags: string[], generic: boolean, snapshots: Record<string, string | null>, testDirectory = 'test', testFileSuffix?: string): string[] {
  if (!report) throw new Error('No accepted coverage report. Call submit_coverage_report before approving a plan.');
  const corrections: string[] = [];
  const existingKeys = new Set(relatedTests.flatMap((file) => file.testNames.map((name) => testIdentity(file.filePath, name))));
  const existingNames = new Set(relatedTests.flatMap((file) => file.testNames));
  const proposedNames = new Set<string>();
  const standardCounts = new Map<string, number>();
  const modifyCounts = new Map<string, number>();
  const standards = new Map(report.standards.map((entry) => [entry.id, entry]));
  const catalog = new Map(selectStandards(tags).standards.map((entry) => [entry.id, entry]));
  const requiredModifications = new Map(report.impact.filter((item) => item.status === 'needs-modification').map((item) => [
    testIdentity(item.test.filePath, item.test.name), item,
  ]));
  for (const [index, behavior] of plan.entries()) {
    const label = `Behavior ${index + 1}`;
    if (behavior.kind === 'repair' || behavior.source.type === 'amendment') corrections.push(`${label} amendment behaviors require amend_plan after initial approval.`);
    const path = behavior.filePath.replace(/\\/g, '/');
    const directory = testDirectory.replace(/\\/g, '/').replace(/\/$/, '');
    if (!isNormalizedPathUnder(path, directory)) {
      corrections.push(`${label} filePath must be a normalized relative path inside ${directory}.`);
    }
    if (generic && behavior.kind === 'add' && !relatedTests.some((entry) => entry.filePath.toLowerCase() === path.toLowerCase()) && (!testFileSuffix || !path.toLowerCase().endsWith(testFileSuffix.toLowerCase()))) corrections.push(`${label} new Generic test file must match testFileSuffix or be a discovered test file.`);
    if (!generic && !path.toLowerCase().endsWith('_test.dart')) corrections.push(`${label} Dart test file must end in _test.dart.`);
    if (behavior.kind === 'add') {
      for (const field of ['name', 'input', 'expectedOutcome'] as const) {
        if (!behavior.test[field].trim()) corrections.push(`${label} needs a nonblank ${field}.`);
      }
      if (proposedNames.has(behavior.test.name) || existingNames.has(behavior.test.name)
        || (generic && Object.values(snapshots).some((text) => text?.includes(behavior.test.name)))) {
        corrections.push(`${label} test name "${behavior.test.name}" is already used. Use a unique new name.`);
      }
      proposedNames.add(behavior.test.name);
      if (behavior.source.type === 'standard') {
        const standard = standards.get(behavior.source.id);
        if (!standard) corrections.push(`${label} names standard "${behavior.source.id}" outside the accepted checklist.`);
        else if (standard.status === 'not-applicable') corrections.push(`${label} names standard "${behavior.source.id}" marked not applicable. Resubmit the coverage report to change it.`);
        standardCounts.set(behavior.source.id, (standardCounts.get(behavior.source.id) ?? 0) + 1);
      }
    } else {
      const key = testIdentity(path, behavior.test.name);
      const impact = requiredModifications.get(key);
      if ((!generic && !existingKeys.has(key)) || !impact) corrections.push(`${label} modifies a test not marked needs-modification in the accepted impact assessment.`);
      if (!behavior.reason.trim() || !behavior.source.requirementReference.trim()) corrections.push(`${label} needs a reason and requirement reference.`);
      modifyCounts.set(key, (modifyCounts.get(key) ?? 0) + 1);
    }
  }
  for (const standard of report.standards) {
    const minimum = standard.resolution === 'partial' ? Math.max(0, (catalog.get(standard.id)?.minCount ?? 0) - new Set((standard.existingTests ?? []).map((ref) => testIdentity(ref.filePath, ref.name))).size)
      : standard.resolution === 'missing' ? 1 : 0;
    if ((standardCounts.get(standard.id) ?? 0) < minimum) corrections.push(`Standard "${standard.id}" still needs ${minimum} proposed test(s) in the approved plan.`);
  }
  for (const [key, item] of requiredModifications) {
    if ((modifyCounts.get(key) ?? 0) !== 1) corrections.push(`Existing test "${item.test.name}" needs exactly one modify behavior.`);
  }
  for (const [key, count] of modifyCounts) if (count > 1 && !requiredModifications.has(key)) corrections.push(`Existing test "${key.split('\0')[1]}" appears in ${count} modify behaviors.`);
  return corrections;
}

export async function suggestAdditionalTests(projectRoot: string, raw: unknown, ctx?: HandlerContext) {
  const { identifier } = identifierSchema.parse(raw);
  const session = await loadSession(projectRoot, identifier);
  if (session.state.phase !== 'propose') throw phaseError(session, 'suggest_additional_tests', 'propose');
  const report = session.state.coverageReport;
  if (!report) throw new Error('No accepted coverage report. Call submit_coverage_report before suggest_additional_tests.');
  const generic = session.state.configuration.guarantees === 'reduced';
  const testDirectory = session.state.configuration.testDirectory ?? 'test';
  const proposedPath = (test: ProposedTest): string => {
    if (test.filePath) return test.filePath.replace(/\\/g, '/');
    if (generic) throw new Error(`Generic proposed test "${test.name}" needs an explicit filePath. Resubmit the coverage report.`);
    const target = session.state.target.path.replace(/\\/g, '/').replace(/^lib\//i, '').replace(/\.dart$/i, '');
    return `${testDirectory}/${target}_test.dart`;
  };
  const plannedTest = ({ name, input, expectedOutcome }: ProposedTest) => ({ name, input, expectedOutcome });
  const guard = (test: ProposedTest) => (test.guard ? { guard: test.guard } : {});
  const behaviors: PlanBehavior[] = [
    ...report.standards.flatMap((standard) => (standard.proposedTests ?? []).map((test) => ({
      kind: 'add' as const, source: { type: 'standard' as const, id: standard.id }, filePath: proposedPath(test), test: plannedTest(test), ...guard(test),
    }))),
    ...report.requirementTests.map((test) => ({ kind: 'add' as const, source: { type: 'requirement' as const }, filePath: proposedPath(test), test: plannedTest(test), ...guard(test) })),
    ...report.impact.filter((item) => item.status === 'needs-modification').map((item) => ({
      kind: 'modify' as const,
      source: { type: 'impact' as const, requirementReference: item.requirementReference! },
      test: { name: item.test.name }, filePath: item.test.filePath, reason: item.reason,
    })),
  ].map((behavior, index) => ({ ...behavior, id: `b${index + 1}` }));
  const coverage = askCoverageDecision(ctx, `Coverage so far for ${identifier} (${behaviors.length} planned test${behaviors.length === 1 ? '' : 's'}). Stop here, or should the AI keep looking for more tests?\n\n${behaviors.map((item) => `- ${item.kind} ${item.filePath} :: ${item.test.name}`).join('\n') || '(no tests planned)'}`);
  if (coverage.decision === 'keep-looking') {
    session.state.coverageReport = null; // the AI must resubmit a report that adds what the human named
    await saveSession(projectRoot, identifier, session);
    return {
      currentPhase: session.summary.phase, nextStep: session.summary.nextStep, planCompiled: false,
      humanDecision: 'keep-looking', humanComment: coverage.comment,
      guidance: 'The human wants more coverage. Add tests for what the comment names, resubmit the coverage report with submit_coverage_report, then call suggest_additional_tests again.',
      ...reducedNote(session, NAMES_NOTE),
    };
  }
  session.state.draftPlan = behaviors;
  session.state.planLocked = false;
  session.state.phase = 'approval';
  await saveSession(projectRoot, identifier, session);
  return {
    currentPhase: session.summary.phase, nextStep: session.summary.nextStep,
    approvalView: {
      tags: session.state.tags,
      evidence: report.standards.filter((item) => item.status === 'covered').map(({ id, existingTests, resolution }) => ({ id, existingTests, resolution })),
      waivers: report.standards.filter((item) => item.status === 'not-applicable').map(({ id, reason }) => ({ id, reason })),
      impact: report.impact,
      behaviors,
    },
    ...reducedNote(session, NAMES_NOTE),
  };
}

/** Approved copy of a behavior with its stable ID; an add keeps exactly name, input and expected outcome. */
export function withId(behavior: PlanBehavior, id: string): PlanBehavior & { id: string } {
  if (behavior.kind !== 'add') return { ...behavior, id, test: { name: behavior.test.name } };
  const { name, input, expectedOutcome } = behavior.test;
  return { ...behavior, id, test: { name, input, expectedOutcome } };
}

/** Loads a session in `approval` and collects the human's decision on the draft plan or pending amendment. */
export async function askPlanDecision(
  root: string,
  raw: unknown,
  ctx: HandlerContext,
): Promise<{ identifier: string; session: SessionRecord; human: HumanDecision }> {
  const { identifier } = identifierSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (session.state.phase !== 'approval') throw phaseError(session, 'approve_plan', 'approval');
  const amendment = session.state.amendment;
  const view = (amendment ? amendment.proposed : session.state.draftPlan)
    .map((item) => `- ${item.kind} ${item.filePath} :: ${item.test.name}${item.kind === 'add' && item.guard ? ` [guard: ${item.guard.reason}]` : ''}`)
    .join('\n') || '(no behaviors)';
  const title = amendment ? 'Approve or reject this plan amendment' : 'Approve or reject this test plan';
  const human = askApproval(ctx, `${title} for ${identifier}:\n\n${view}`);
  return { identifier, session, human };
}

/** Records the human's decision on the initial draft plan. Approval snapshots every bound file and assigns stable IDs. */
export async function decidePlan(root: string, identifier: string, session: SessionRecord, human: HumanDecision) {
  const { decision } = human;
  if (decision === 'reject') {
    session.state.coverageReport = null;
    session.state.draftPlan = [];
    session.state.planLocked = false;
    session.state.phase = 'propose';
  } else {
    const plan = session.state.draftPlan;
    const configuration = session.state.configuration;
    const corrections = validateEditedPlan(
      session.state.coverageReport, plan,
      session.state.relatedTests ?? [],
      session.state.tags,
      configuration.guarantees === 'reduced',
      session.snapshots,
      configuration.testDirectory ?? 'test',
      configuration.testFileSuffix,
    );
    if (corrections.length) return {
      error: 'The plan does not satisfy the accepted coverage report.', corrections,
      currentPhase: session.state.phase,
      nextStep: 'The human may reject the plan; then resubmit the coverage report.',
      ...reducedNote(session, NAMES_NOTE),
    };
    const snapshots = { ...session.snapshots };
    const directory = configuration.testDirectory ?? 'test';
    const captured = new Set<string>();
    for (const behavior of plan) {
      const normalized = fileKey(behavior.filePath);
      if (captured.has(normalized)) continue;
      const key = snapshotKey(snapshots, behavior.filePath) ?? behavior.filePath;
      snapshots[key] = await readTestSnapshot(root, directory, behavior.filePath);
      captured.add(normalized);
    }
    const approved = plan.map((behavior, index) => withId(behavior, `b${index + 1}`));
    session.snapshots = snapshots;
    session.state.draftPlan = [];
    session.state.behaviors = approved.map((behavior) => ({ ...behavior, status: 'pending' as const }));
    session.state.planLocked = true;
    session.state.phase = approved.length ? 'ready' : 'done';
  }
  session.state.approval = { decision, ...(human.comment ? { comment: human.comment } : {}) };
  await saveSession(root, identifier, session);
  const baselineWarnings = widgetWarnings(session.state.baseline?.warnings ?? []);
  const completion = session.state.phase === 'done' ? await completeSession(root, identifier, session, baselineWarnings) : {};
  return {
    currentPhase: session.summary.phase, nextStep: session.summary.nextStep,
    decision, ...(human.comment ? { comment: human.comment } : {}), planLocked: session.state.planLocked,
    behaviors: session.state.behaviors,
    ...completion,
    ...reducedNote(session, NAMES_NOTE),
  };
}
