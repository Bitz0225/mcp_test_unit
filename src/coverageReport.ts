import * as z from 'zod/v4';
import { identifierSchema, loadSession, phaseError, reducedNote, saveSession, type SessionRecord, NAMES_NOTE } from './sessionStore.js';
import { fileKey, isNormalizedPathUnder, testIdentity } from './paths.js';
import type { CoverageReport } from './sessionSchema.js';
import { selectStandards } from './standardsCatalog.js';

const testRefSchema = z.object({ filePath: z.string(), name: z.string() });
const proposedTestSchema = z.object({
  name: z.string(), input: z.string(), expectedOutcome: z.string(), filePath: z.string().optional(),
  guard: z.object({ reason: z.string() }).optional(),
});
const decisionSchema = z.object({
  id: z.string(), status: z.enum(['covered', 'missing', 'not-applicable']),
  existingTests: z.array(testRefSchema).optional(), proposedTests: z.array(proposedTestSchema).optional(), reason: z.string().optional(),
});
const impactSchema = z.object({
  test: testRefSchema, status: z.enum(['unaffected', 'needs-modification']),
  reason: z.string(), requirementReference: z.string().optional(),
});
export const coverageReportInputSchema = identifierSchema.extend({
  standards: z.array(decisionSchema),
  requirementTests: z.array(proposedTestSchema),
  impact: z.array(impactSchema),
});

type Input = z.infer<typeof coverageReportInputSchema>;
type ProposedTest = z.infer<typeof proposedTestSchema>;
type TestRef = z.infer<typeof testRefSchema>;

const testKey = (test: TestRef): string => testIdentity(test.filePath, test.name);
function nonblank(value: string | undefined): boolean { return !!value?.trim(); }

function validateProposals(tests: ProposedTest[], label: string, corrections: string[], names: Set<string>, existingNames: Set<string>): void {
  for (const [index, proposed] of tests.entries()) {
    const at = `${label} proposal ${index + 1}`;
    for (const field of ['name', 'input', 'expectedOutcome'] as const) {
      if (!nonblank(proposed[field])) corrections.push(`${at} needs a nonblank ${field}.`);
    }
    if (nonblank(proposed.name)) {
      if (names.has(proposed.name)) corrections.push(`${at} repeats proposed test name "${proposed.name}". Use a unique name.`);
      if (existingNames.has(proposed.name)) corrections.push(`${at} collides with existing test "${proposed.name}". Put modifications in the impact assessment.`);
      names.add(proposed.name);
    }
    if (proposed.guard && !nonblank(proposed.guard.reason)) corrections.push(`${at} is a guard test and needs a reason: the rule it protects and why it cannot fail first.`);
  }
}

export function validateCoverageReport(session: SessionRecord, input: Input): { corrections: string[]; report?: undefined } | { corrections: []; report: CoverageReport } {
  const corrections: string[] = [];
  const tags = session.state.tags;
  const checklist = selectStandards(tags).standards;
  const listed = session.state.relatedTests ?? [];
  const generic = session.state.configuration.guarantees === 'reduced';
  const byFile = new Map(listed.map((entry) => [fileKey(entry.filePath), entry]));
  const existingKeys = new Set(listed.flatMap((entry) => entry.testNames.map((name) => testKey({ filePath: entry.filePath, name }))));
  const existingNames = new Set(listed.flatMap((entry) => entry.testNames));
  const names = new Set<string>();
  const standardIds = new Set(checklist.map((entry) => entry.id));
  const decisionCounts = new Map<string, number>();

  function checkReference(reference: TestRef, label: string): void {
    const entry = byFile.get(fileKey(reference.filePath));
    if (!entry) {
      corrections.push(`${label} cites file "${reference.filePath}" outside the discovered related tests. Cite a listed test file.`);
    } else if (!nonblank(reference.name) || (generic
      ? !Object.entries(session.snapshots).some(([path, text]) => fileKey(path) === fileKey(reference.filePath) && text?.includes(reference.name))
      : !existingKeys.has(testKey(reference)))) {
      corrections.push(`${label} cites test "${reference.name}" not found in ${reference.filePath}. Cite a discovered test name${generic ? ' present in its saved snapshot' : ''}.`);
    }
    if (generic && nonblank(reference.name)) existingNames.add(reference.name);
  }

  const normalized: CoverageReport['standards'] = [];
  for (const decision of input.standards) {
    decisionCounts.set(decision.id, (decisionCounts.get(decision.id) ?? 0) + 1);
    if (!standardIds.has(decision.id)) {
      corrections.push(`Unknown standard "${decision.id}". Use an id from the filtered checklist.`);
      continue;
    }
    const standard = checklist.find((entry) => entry.id === decision.id)!;
    const refs = decision.existingTests ?? [];
    const proposals = decision.proposedTests ?? [];
    const uniqueRefs = new Set(refs.map(testKey));
    if (uniqueRefs.size !== refs.length) corrections.push(`Standard "${decision.id}" cites the same existing test more than once. Cite distinct tests.`);
    for (const ref of refs) checkReference(ref, `Standard "${decision.id}"`);
    validateProposals(proposals, `Standard "${decision.id}"`, corrections, names, existingNames);
    if (decision.status === 'covered') {
      if (!refs.length) corrections.push(`Standard "${decision.id}" marked covered has no existing test. Mark it missing and propose a test.`);
      const shortfall = Math.max(0, standard.minCount - uniqueRefs.size);
      if (proposals.length < shortfall) corrections.push(`Standard "${decision.id}" cites ${uniqueRefs.size} distinct existing test(s), below minCount ${standard.minCount}. Propose ${shortfall} concrete test(s) for the partial gap.`);
      if (!shortfall && proposals.length) corrections.push(`Standard "${decision.id}" already meets minCount. Remove its extra proposals or put requirement-derived tests in requirementTests.`);
      normalized.push({ ...decision, resolution: shortfall ? 'partial' : 'covered' });
    } else if (decision.status === 'missing') {
      if (refs.length) corrections.push(`Standard "${decision.id}" is missing but cites existing tests. Remove the citations or mark it covered with a partial gap.`);
      if (!proposals.length) corrections.push(`Standard "${decision.id}" is missing. Propose at least one test with a name, input, and expected outcome.`);
      normalized.push({ ...decision, resolution: 'missing' });
    } else {
      if (!nonblank(decision.reason)) corrections.push(`Standard "${decision.id}" marked not applicable needs a human-readable reason.`);
      if (refs.length || proposals.length) corrections.push(`Standard "${decision.id}" is not applicable. Remove its cited and proposed tests.`);
      normalized.push({ ...decision, resolution: 'not-applicable' });
    }
  }
  for (const entry of checklist) {
    const count = decisionCounts.get(entry.id) ?? 0;
    if (!count) corrections.push(`Standard "${entry.id}" has no entry. Mark it covered, missing, or not applicable.`);
    if (count > 1) corrections.push(`Standard "${entry.id}" has ${count} entries. Submit exactly one decision.`);
  }

  validateProposals(input.requirementTests, 'Requirement-derived', corrections, names, existingNames);
  const impactCounts = new Map<string, number>();
  for (const item of input.impact) {
    const key = testKey(item.test);
    impactCounts.set(key, (impactCounts.get(key) ?? 0) + 1);
    checkReference(item.test, 'Impact assessment');
    if (!nonblank(item.reason)) corrections.push(`Impact entry "${item.test.name}" needs a reason.`);
    if (item.status === 'needs-modification' && !nonblank(item.requirementReference)) corrections.push(`Impact entry "${item.test.name}" needs a named requirement reference.`);
  }
  if (session.state.mode === 'alter') {
    if (!generic) for (const entry of listed) for (const name of entry.testNames) {
      if (!impactCounts.has(testKey({ filePath: entry.filePath, name }))) corrections.push(`Existing test "${name}" in ${entry.filePath} has no impact entry. Mark it unaffected or needs modification with a reason.`);
    }
    for (const [key, count] of impactCounts) if (count > 1) corrections.push(`Impact assessment repeats test "${key.split('\0')[1]}". Classify each test exactly once.`);
  } else if (input.impact.length) {
    corrections.push('This is a new-mode session. Remove the impact assessment; no related existing tests were discovered.');
  }
  for (const proposed of [...input.standards.flatMap((entry) => entry.proposedTests ?? []), ...input.requirementTests]) {
    if (generic && !proposed.filePath?.trim()) corrections.push(`Generic proposed test "${proposed.name}" needs an explicit filePath; no adapter can choose one.`);
    if (proposed.filePath) {
      const directory = session.state.configuration.testDirectory ?? 'test';
      if (!isNormalizedPathUnder(proposed.filePath, directory)) corrections.push(`Proposed test "${proposed.name}" filePath must be inside the configured test directory.`);
    }
    if (generic && existingNames.has(proposed.name)) corrections.push(`Proposed test "${proposed.name}" collides with an existing test in the Generic inventory. Use a new name.`);
    if (generic && proposed.guard) corrections.push(`Proposed test "${proposed.name}" is a guard test. Guard tests need Full adapter per-test results; remove guard in Generic mode.`);
  }
  if (corrections.length) return { corrections };
  return { corrections: [], report: { standards: normalized, requirementTests: input.requirementTests, impact: input.impact } };
}

export async function submitCoverageReport(projectRoot: string, raw: unknown) {
  const parsed = coverageReportInputSchema.safeParse(raw);
  if (!parsed.success) {
    const id = z.object({ identifier: z.string() }).safeParse(raw);
    const session = id.success ? await loadSession(projectRoot, id.data.identifier).catch(() => undefined) : undefined;
    return {
      accepted: false, currentPhase: session?.state.phase ?? 'unknown',
      nextStep: 'Correct the coverage report fields and resubmit.',
      corrections: parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`),
      ...reducedNote(session, NAMES_NOTE),
    };
  }
  const input = parsed.data;
  const session = await loadSession(projectRoot, input.identifier);
  if (session.state.phase !== 'propose') throw phaseError(session, 'submit_coverage_report', 'propose');
  if (!session.state.standardsRequested) throw new Error('Call get_applicable_standards before submitting a coverage report.');
  const result = validateCoverageReport(session, input);
  if (!result.report) return { accepted: false, currentPhase: session.state.phase, nextStep: 'Correct the listed entries and resubmit the coverage report.', corrections: result.corrections, ...reducedNote(session, NAMES_NOTE) };
  session.state.coverageReport = result.report;
  await saveSession(projectRoot, input.identifier, session);
  return { accepted: true, currentPhase: session.state.phase, nextStep: session.summary.nextStep, report: result.report, ...reducedNote(session, NAMES_NOTE) };
}
