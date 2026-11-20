import * as z from 'zod/v4';
import { loadSession, saveSession } from './sessionStore.js';
import { selectStandards } from './standardsCatalog.js';

export const planIdentifierSchema = z.object({ identifier: z.string().regex(/^[a-z0-9_]+$/) });

const testSchema = z.object({ name: z.string(), input: z.string(), expectedOutcome: z.string(), filePath: z.string().optional() });
const testReferenceSchema = z.object({ filePath: z.string(), name: z.string() });
const plannedAddTestSchema = z.strictObject({ name: z.string(), input: z.string(), expectedOutcome: z.string() });
const plannedModifyTestSchema = z.strictObject({ name: z.string() });
const reportSchema = z.object({
  standards: z.array(z.object({
    id: z.string(), status: z.enum(['covered', 'missing', 'not-applicable']),
    existingTests: z.array(testReferenceSchema).optional(), proposedTests: z.array(testSchema).optional(),
    reason: z.string().optional(), resolution: z.enum(['covered', 'partial', 'missing', 'not-applicable']),
  })),
  requirementTests: z.array(testSchema),
  impact: z.array(z.object({
    test: testReferenceSchema, status: z.enum(['unaffected', 'needs-modification']),
    reason: z.string(), requirementReference: z.string().optional(),
  })),
});

export type PlanBehavior =
  | { id?: string; filePath: string; kind: 'add'; source: { type: 'standard'; id: string } | { type: 'requirement' } | { type: 'amendment'; requirementReference: string }; test: z.infer<typeof plannedAddTestSchema>; reason?: string }
  | { id?: string; filePath: string; kind: 'modify' | 'repair'; source: { type: 'impact' | 'amendment'; requirementReference: string }; test: z.infer<typeof plannedModifyTestSchema>; reason: string };

export const planBehaviorSchema = z.discriminatedUnion('kind', [
  z.object({ id: z.string().optional(), filePath: z.string(), kind: z.literal('add'), reason: z.string().optional(), source: z.discriminatedUnion('type', [
    z.object({ type: z.literal('standard'), id: z.string() }),
    z.object({ type: z.literal('requirement') }),
    z.object({ type: z.literal('amendment'), requirementReference: z.string() }),
  ]), test: plannedAddTestSchema }),
  z.object({ id: z.string().optional(), filePath: z.string(), kind: z.enum(['modify', 'repair']), source: z.object({
    type: z.enum(['impact', 'amendment']), requirementReference: z.string(),
  }), test: plannedModifyTestSchema, reason: z.string() }),
]);

export function validateEditedPlan(reportRaw: unknown, plan: PlanBehavior[], relatedTests: { filePath: string; testNames: string[] }[], tags: string[], generic: boolean, snapshots: Record<string, string | null>, testDirectory = 'test', testFileSuffix?: string): string[] {
  const report = reportSchema.parse(reportRaw);
  const corrections: string[] = [];
  const existingKeys = new Set(relatedTests.flatMap((file) => file.testNames.map((name) => `${file.filePath.replace(/\\/g, '/').toLowerCase()}\0${name}`)));
  const existingNames = new Set(relatedTests.flatMap((file) => file.testNames));
  const proposedNames = new Set<string>();
  const standardCounts = new Map<string, number>();
  const modifyCounts = new Map<string, number>();
  const standards = new Map(report.standards.map((entry) => [entry.id, entry]));
  const catalog = new Map(selectStandards(tags).standards.map((entry) => [entry.id, entry]));
  const requiredModifications = new Map(report.impact.filter((item) => item.status === 'needs-modification').map((item) => [
    `${item.test.filePath.replace(/\\/g, '/').toLowerCase()}\0${item.test.name}`, item,
  ]));
  for (const [index, behavior] of plan.entries()) {
    const label = `Behavior ${index + 1}`;
    if (behavior.kind === 'repair' || behavior.source.type === 'amendment') corrections.push(`${label} amendment behaviors require amend_plan after initial approval.`);
    const path = behavior.filePath.replace(/\\/g, '/');
    const directory = testDirectory.replace(/\\/g, '/').replace(/\/$/, '');
    if (path.startsWith('/') || /^[a-z]:/i.test(path) || path.split('/').some((part) => !part || part === '.' || part === '..') || !path.toLowerCase().startsWith(`${directory.toLowerCase()}/`)) {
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
      const key = `${path.toLowerCase()}\0${behavior.test.name}`;
      const impact = requiredModifications.get(key);
      if ((!generic && !existingKeys.has(key)) || !impact) corrections.push(`${label} modifies a test not marked needs-modification in the accepted impact assessment.`);
      if (!behavior.reason.trim() || !behavior.source.requirementReference.trim()) corrections.push(`${label} needs a reason and requirement reference.`);
      modifyCounts.set(key, (modifyCounts.get(key) ?? 0) + 1);
    }
  }
  for (const standard of report.standards) {
    const minimum = standard.resolution === 'partial' ? Math.max(0, (catalog.get(standard.id)?.minCount ?? 0) - new Set((standard.existingTests ?? []).map((ref) => `${ref.filePath.replace(/\\/g, '/').toLowerCase()}\0${ref.name}`)).size)
      : standard.resolution === 'missing' ? 1 : 0;
    if ((standardCounts.get(standard.id) ?? 0) < minimum) corrections.push(`Standard "${standard.id}" still needs ${minimum} proposed test(s) in the approved plan.`);
  }
  for (const [key, item] of requiredModifications) {
    if ((modifyCounts.get(key) ?? 0) !== 1) corrections.push(`Existing test "${item.test.name}" needs exactly one modify behavior.`);
  }
  for (const [key, count] of modifyCounts) if (count > 1 && !requiredModifications.has(key)) corrections.push(`Existing test "${key.split('\0')[1]}" appears in ${count} modify behaviors.`);
  return corrections;
}

export async function suggestAdditionalTests(projectRoot: string, raw: unknown): Promise<object> {
  const { identifier } = planIdentifierSchema.parse(raw);
  const session = await loadSession(projectRoot, identifier);
  if (session.state.phase !== 'propose') throw new Error(`Session is in ${session.state.phase}. suggest_additional_tests is only allowed in propose. Next: ${session.summary.nextStep}`);
  if (!session.state.coverageReport) throw new Error('No accepted coverage report. Call submit_coverage_report before suggest_additional_tests.');
  const report = reportSchema.parse(session.state.coverageReport);
  const generic = (session.state.configuration as { guarantees?: string }).guarantees === 'reduced';
  const testDirectory = (session.state.configuration as { testDirectory?: string }).testDirectory ?? 'test';
  const proposedPath = (test: z.infer<typeof testSchema>): string => {
    if (test.filePath) return test.filePath.replace(/\\/g, '/');
    if (generic) throw new Error(`Generic proposed test "${test.name}" needs an explicit filePath. Resubmit the coverage report.`);
    const target = session.state.target.path.replace(/\\/g, '/').replace(/^lib\//i, '').replace(/\.dart$/i, '');
    return `${testDirectory}/${target}_test.dart`;
  };
  const plannedTest = ({ name, input, expectedOutcome }: z.infer<typeof testSchema>) => ({ name, input, expectedOutcome });
  const behaviors: PlanBehavior[] = [
    ...report.standards.flatMap((standard) => (standard.proposedTests ?? []).map((test) => ({
      kind: 'add' as const, source: { type: 'standard' as const, id: standard.id }, filePath: proposedPath(test), test: plannedTest(test),
    }))),
    ...report.requirementTests.map((test) => ({ kind: 'add' as const, source: { type: 'requirement' as const }, filePath: proposedPath(test), test: plannedTest(test) })),
    ...report.impact.filter((item) => item.status === 'needs-modification').map((item) => ({
      kind: 'modify' as const,
      source: { type: 'impact' as const, requirementReference: item.requirementReference! },
      test: { name: item.test.name }, filePath: item.test.filePath, reason: item.reason,
    })),
  ].map((behavior, index) => ({ ...behavior, id: `b${index + 1}` }));
  session.state.plan = behaviors;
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
    ...((session.state.configuration as { guarantees?: string }).guarantees === 'reduced'
      ? { note: 'Reduced guarantees: Generic test names are checked in saved file text; completeness cannot be proven.' } : {}),
  };
}
