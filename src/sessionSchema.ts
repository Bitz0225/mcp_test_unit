import * as z from 'zod/v4';
import type { TestCaseResult, TestRunResult } from './testRunner/types.js';

// One strict schema for the persisted session `state`. Types below are inferred from it, so code needs no casts.
// A file that does not match is refused (CLAUDE.md §5.2: start a new session).

export const phaseSchema = z.enum(['discover', 'propose', 'approval', 'ready', 'red', 'green', 'refactor', 'done']);
const snapshotSchema = z.string().nullable();
export const snapshotsSchema = z.record(z.string(), snapshotSchema);

const testCaseResultSchema = z.strictObject({
  name: z.string(),
  filePath: z.string().optional(),
  line: z.number().optional(),
  status: z.enum(['passed', 'failed', 'skipped']),
  failureKind: z.enum(['assertion', 'runtime', 'setup', 'timeout', 'unknown']).optional(),
  message: z.string().optional(),
  stackTrace: z.string().optional(),
  outOfScope: z.boolean().optional(),
}) satisfies z.ZodType<TestCaseResult>;

export const testRunResultSchema = z.strictObject({
  framework: z.enum(['dart', 'flutter', 'generic']),
  guarantees: z.enum(['full', 'reduced']),
  exitCode: z.number().nullable(),
  timedOut: z.boolean(),
  durationMs: z.number(),
  tests: z.array(testCaseResultSchema),
  errors: z.array(z.string()),
  warnings: z.array(z.string()),
}) satisfies z.ZodType<TestRunResult>;

export const configurationSchema = z.strictObject({
  status: z.enum(['resolved', 'ambiguous', 'needs-input']),
  language: z.string().optional(),
  framework: z.string().optional(),
  testDirectory: z.string().optional(),
  baseCommand: z.strictObject({
    executable: z.string(),
    args: z.array(z.string()),
    source: z.literal('human-confirmed').optional(),
  }).optional(),
  guarantees: z.enum(['full', 'reduced']).optional(),
  evidence: z.array(z.string()).optional(),
  candidates: z.array(z.string()).optional(),
  testFileSuffix: z.string().optional(),
});

const testReferenceSchema = z.strictObject({ filePath: z.string(), name: z.string() });
/** A guard test protects a rule that correct code always meets, so it must pass in Red (guide §5.5). Approved with the plan. */
const guardSchema = z.strictObject({ reason: z.string() });
const proposedTestSchema = z.strictObject({
  name: z.string(),
  input: z.string(),
  expectedOutcome: z.string(),
  filePath: z.string().optional(),
  guard: guardSchema.optional(),
});

export const coverageReportSchema = z.strictObject({
  standards: z.array(z.strictObject({
    id: z.string(),
    status: z.enum(['covered', 'missing', 'not-applicable']),
    existingTests: z.array(testReferenceSchema).optional(),
    proposedTests: z.array(proposedTestSchema).optional(),
    reason: z.string().optional(),
    resolution: z.enum(['covered', 'partial', 'missing', 'not-applicable']),
  })),
  requirementTests: z.array(proposedTestSchema),
  impact: z.array(z.strictObject({
    test: testReferenceSchema,
    status: z.enum(['unaffected', 'needs-modification']),
    reason: z.string(),
    requirementReference: z.string().optional(),
  })),
});

const plannedAddTestSchema = z.strictObject({ name: z.string(), input: z.string(), expectedOutcome: z.string() });
const plannedModifyTestSchema = z.strictObject({ name: z.string() });
const addBehaviorSchema = z.strictObject({
  id: z.string().optional(),
  filePath: z.string(),
  kind: z.literal('add'),
  reason: z.string().optional(),
  source: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('standard'), id: z.string() }),
    z.strictObject({ type: z.literal('requirement') }),
    z.strictObject({ type: z.literal('amendment'), requirementReference: z.string() }),
  ]),
  test: plannedAddTestSchema,
  guard: guardSchema.optional(),
});
const changeBehaviorSchema = z.strictObject({
  id: z.string().optional(),
  filePath: z.string(),
  kind: z.enum(['modify', 'repair']),
  source: z.strictObject({ type: z.enum(['impact', 'amendment']), requirementReference: z.string() }),
  test: plannedModifyTestSchema,
  reason: z.string(),
});
export const planBehaviorSchema = z.discriminatedUnion('kind', [addBehaviorSchema, changeBehaviorSchema]);

const statusSchema = z.enum(['pending', 'active', 'suspended', 'done']);
const behaviorSchema = z.discriminatedUnion('kind', [
  addBehaviorSchema.extend({ id: z.string(), status: statusSchema }),
  changeBehaviorSchema.extend({ id: z.string(), status: statusSchema }),
]);

export const referenceImpactSchema = z.strictObject({
  filePath: z.string(),
  name: z.string(),
  reason: z.string(),
  status: z.enum(['failed', 'skipped', 'missing']),
  previouslyPassed: z.boolean(),
});

const cyclePhaseSchema = z.enum(['red', 'green', 'refactor']);
const suspendedCycleSchema = z.strictObject({
  behaviorId: z.string(),
  phase: cyclePhaseSchema,
  postRedSnapshots: snapshotsSchema.nullable(),
  writtenThisCycle: z.boolean(),
});

/** Phases in which amend_plan may be called; approval returns to the same phase. */
export const amendablePhaseSchema = z.enum(['ready', 'red', 'green', 'refactor']);
const amendmentSchema = z.strictObject({
  returnPhase: amendablePhaseSchema,
  proposed: z.array(planBehaviorSchema),
  impactEvidence: z.array(referenceImpactSchema),
});

const changedTestDiffSchema = z.strictObject({
  behaviorId: z.string(),
  kind: z.enum(['add', 'modify', 'repair']),
  filePath: z.string(),
  before: snapshotSchema,
  after: snapshotSchema,
});

export const stateSchema = z.strictObject({
  title: z.string(),
  requirements: z.string(),
  target: z.strictObject({
    path: z.string(),
    languageHint: z.string().optional(),
    frameworkHint: z.string().optional(),
  }),
  phase: phaseSchema,
  configuration: configurationSchema,
  relatedTestFiles: z.array(z.string()),
  relatedTests: z.array(z.strictObject({ filePath: z.string(), testNames: z.array(z.string()) })).optional(),
  mode: z.enum(['new', 'alter']).optional(),
  discoveryComplete: z.boolean().optional(),
  tags: z.array(z.string()),
  standardsRequested: z.boolean(),
  coverageReport: coverageReportSchema.nullable(),
  /** Unapproved draft from suggest_additional_tests; emptied on approval, when `behaviors` takes over. */
  draftPlan: z.array(planBehaviorSchema),
  planLocked: z.boolean(),
  approval: z.strictObject({ decision: z.enum(['approve', 'reject']), comment: z.string().optional() }).optional(),
  behaviors: z.array(behaviorSchema),
  baseline: testRunResultSchema.nullable(),
  reference: testRunResultSchema.nullable(),
  activeBehaviorId: z.string().nullable(),
  outOfScopeWarnings: z.array(z.string()),
  sourceHash: z.string().optional(),
  writtenThisCycle: z.boolean().optional(),
  postRedSnapshots: snapshotsSchema.nullable().optional(),
  latestImpacts: z.array(referenceImpactSchema).optional(),
  amendment: amendmentSchema.nullable().optional(),
  suspendedCycles: z.array(suspendedCycleSchema).optional(),
  repairEvidence: z.record(z.string(), referenceImpactSchema).optional(),
  changedTestDiffs: z.array(changedTestDiffSchema).optional(),
});

export type SessionState = z.infer<typeof stateSchema>;
export type Configuration = z.infer<typeof configurationSchema>;
export type CoverageReport = z.infer<typeof coverageReportSchema>;
export type PlanBehavior = z.infer<typeof planBehaviorSchema>;
export type Behavior = z.infer<typeof behaviorSchema>;
export type ReferenceImpact = z.infer<typeof referenceImpactSchema>;
export type SuspendedCycle = z.infer<typeof suspendedCycleSchema>;
export type PendingAmendment = z.infer<typeof amendmentSchema>;
export type Snapshots = z.infer<typeof snapshotsSchema>;
