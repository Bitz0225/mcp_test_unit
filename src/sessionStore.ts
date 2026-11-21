import { link, lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { resolve, posix, win32 } from 'node:path';
import { randomUUID } from 'node:crypto';
import * as z from 'zod/v4';
import { fileKey, within } from './paths.js';
import { snapshotsSchema, stateSchema, type SessionState, type Snapshots } from './sessionSchema.js';

const identifierPattern = z.string().regex(/^[a-z0-9_]+$/);
/** Base input schema for every tool that acts on an existing session. */
export const identifierSchema = z.object({ identifier: identifierPattern });

export const createSessionInputSchema = z.object({
  title: z.string().trim().min(1),
  requirements: z.string().trim().min(1),
  targetPath: z.string().trim().min(1),
  languageHint: z.string().trim().min(1).optional(),
  frameworkHint: z.string().trim().min(1).optional(),
});

export type CreateSessionInput = z.infer<typeof createSessionInputSchema>;

const sessionFileSchema = z.strictObject({
  summary: z.unknown(),
  state: stateSchema,
  snapshots: snapshotsSchema,
});

export type { SessionState };
export interface SessionSummary {
  targetPath: string;
  relatedTestFiles: string[];
  phase: string;
  configurationStatus: 'resolved' | 'ambiguous' | 'needs-input';
  behaviorStatuses: string[];
  nextStep: string;
}
export interface SessionRecord {
  summary: SessionSummary;
  state: SessionState;
  snapshots: Snapshots;
}

export function phaseError(session: SessionRecord, tool: string, allowed: string): Error {
  return new Error(`Session is in ${session.state.phase}. ${tool} is only allowed in ${allowed}. Next: ${session.summary.nextStep}`);
}

export const CYCLE_NOTE = 'Reduced guarantees: Generic mode uses whole-suite exit codes and cannot identify one failing test.';
export const NAMES_NOTE = 'Reduced guarantees: Generic test names are checked in saved file text; completeness cannot be proven.';
export const EXIT_CODE_NOTE = 'Reduced guarantees: Generic mode uses exit-code results and cannot run a single test.';

/** The reduced-guarantees note every Generic-mode response carries; `{}` in Full mode. */
export function reducedNote(session: SessionRecord | undefined, text: string): { note?: string } {
  return session?.state.configuration.guarantees === 'reduced' ? { note: text } : {};
}

export async function createSession(projectRoot: string, rawInput: unknown): Promise<{ identifier: string; session: SessionRecord }> {
  const input = createSessionInputSchema.parse(rawInput);
  const targetPath = normalizeTargetPath(input.targetPath);
  const { sessionsDirectory } = await getSessionsDirectory(projectRoot, true);
  const identifier = identifierForTarget(targetPath);
  const filePath = resolve(sessionsDirectory, `${identifier}.json`);
  let existing: SessionRecord | undefined;
  try {
    existing = await readSessionFile(filePath);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  if (existing) {
    if (fileKey(existing.state.target.path) === fileKey(targetPath)) {
      throw new Error(`A session for this target already exists (id: ${identifier}, phase: ${existing.state.phase}). Inspect its file and continue it with that id, or delete it, then create the session again.`);
    }
    throw new Error(`Session identifier collision: target "${targetPath}" maps to id "${identifier}", which is already used by target "${existing.state.target.path}". No session was created. Choose a target path that maps to a different identifier.`);
  }

  const state = stateSchema.parse({
    title: input.title,
    requirements: input.requirements,
    target: {
      path: targetPath,
      ...(input.languageHint ? { languageHint: input.languageHint } : {}),
      ...(input.frameworkHint ? { frameworkHint: input.frameworkHint } : {}),
    },
    phase: 'discover',
    configuration: { status: 'needs-input' },
    relatedTestFiles: [],
    tags: [],
    standardsRequested: false,
    coverageReport: null,
    draftPlan: [],
    planLocked: false,
    behaviors: [],
    baseline: null,
    reference: null,
    activeBehaviorId: null,
    outOfScopeWarnings: [],
  });
  const session = { summary: summarize(state), state, snapshots: {} };
  await writeNewSession(sessionsDirectory, filePath, session);
  return { identifier, session };
}

export async function getSessionStatus(projectRoot: string, identifier: string): Promise<{ identifier: string; summary: SessionSummary }> {
  const session = await loadSession(projectRoot, identifier);
  return { identifier, summary: session.summary };
}

export async function loadSession(projectRoot: string, identifier: string): Promise<SessionRecord> {
  if (!identifierPattern.safeParse(identifier).success) throw new Error('Invalid session identifier. Use the identifier returned by create_session.');
  const { sessionsDirectory } = await getSessionsDirectory(projectRoot, false);
  return readSessionFile(resolve(sessionsDirectory, `${identifier}.json`));
}

export async function saveSession(projectRoot: string, identifier: string, session: SessionRecord): Promise<void> {
  const current = await loadSession(projectRoot, identifier);
  if (current.state.target.path !== session.state.target.path) throw new Error('Session target cannot change.');
  const { sessionsDirectory } = await getSessionsDirectory(projectRoot, false);
  const filePath = resolve(sessionsDirectory, `${identifier}.json`);
  const temporaryPath = resolve(sessionsDirectory, `.${randomUUID()}.tmp`);
  // Validate before writing so a malformed state is caught here, not on the next load.
  const parsed = stateSchema.safeParse(session.state);
  if (!parsed.success) throw new Error(`Internal error: refusing to save an invalid session state: ${parsed.error.message}`);
  session.summary = summarize(session.state);
  try {
    await writeFile(temporaryPath, JSON.stringify(session, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    await rename(temporaryPath, filePath);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

/** Deletes only the named session's own JSON file inside test_sessions/. Never touches tests or source. */
export async function deleteSession(projectRoot: string, identifier: string): Promise<void> {
  if (!identifierPattern.safeParse(identifier).success) throw new Error('Invalid session identifier. Use the identifier returned by create_session.');
  const { sessionsDirectory } = await getSessionsDirectory(projectRoot, false);
  const filePath = resolve(sessionsDirectory, `${identifier}.json`);
  const details = await lstat(filePath);
  if (!details.isFile() || details.isSymbolicLink()) throw new Error('Session path is not a regular server-owned file.');
  await rm(filePath);
}

function summarize(state: SessionState): SessionSummary {
  return {
    targetPath: state.target.path,
    relatedTestFiles: [...state.relatedTestFiles],
    phase: state.phase,
    configurationStatus: state.configuration.status,
    behaviorStatuses: state.behaviors.map((behavior) => behavior.status),
    nextStep: NEXT_STEP[state.phase](state),
  };
}

const NEXT_STEP: Record<SessionState['phase'], (state: SessionState) => string> = {
  discover: (state) => {
    if (state.baseline) return 'Discovery is complete; call get_applicable_standards.';
    if (state.configuration.status !== 'resolved') {
      return 'Call find_related_tests, then ask the human for unresolved configuration and call configure_session.';
    }
    if (state.discoveryComplete) return 'Call run_tests to record the whole-suite baseline.';
    return 'Call find_related_tests to discover related tests and project configuration.';
  },
  propose: (state) => {
    if (state.coverageReport) return 'Call suggest_additional_tests to compile the accepted report.';
    if (state.standardsRequested) return 'Call submit_coverage_report with the filtered checklist.';
    return 'Call get_applicable_standards.';
  },
  approval: () => 'Present the approval view to the human, then call approve_plan with their decision.',
  ready: () => 'Call start_cycle for the next approved behavior.',
  red: () => 'Write the bound test file, then call verify_red.',
  green: () => 'Implement the behavior, then call verify_green.',
  refactor: () => 'Call verify_refactor after cleanup.',
  done: () => 'The session is done; the final summary was returned once and the session file is removed.',
};

function normalizeTargetPath(value: string): string {
  const targetPath = value.trim().replace(/\\/g, '/');
  if (targetPath.startsWith('/') || win32.isAbsolute(value) || /^[a-z]:/i.test(targetPath)) {
    throw new Error('Target path must be relative to the project root.');
  }
  const segments = targetPath.split('/');
  if (segments.some((part) => part === '..' || part === '.' || part === '')) {
    throw new Error('Target path must be a normalized path inside the project root.');
  }
  if (/[*?<>|"]/.test(targetPath) || !posix.extname(segments[segments.length - 1]!)) {
    throw new Error('Target must be exactly one source file path (with a file extension and no wildcards), relative to the project root.');
  }
  return segments.join('/');
}

function identifierForTarget(targetPath: string): string {
  const withoutSourceRoot = targetPath.replace(/^lib\//i, '');
  const withoutExtension = posix.extname(withoutSourceRoot)
    ? withoutSourceRoot.slice(0, -posix.extname(withoutSourceRoot).length)
    : withoutSourceRoot;
  const name = withoutExtension
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `${name || 'target'}_test`;
}

async function getSessionsDirectory(projectRoot: string, create: boolean): Promise<{ sessionsDirectory: string }> {
  const root = await realpath(resolve(projectRoot));
  const requested = resolve(root, 'test_sessions');
  if (create) await mkdir(requested, { recursive: true });
  const sessionsDirectory = await realpath(requested).catch((error: unknown) => {
    if (isMissing(error)) throw new Error('No session directory exists for this project. Create a session first.');
    throw error;
  });
  if (!within(root, sessionsDirectory)) {
    throw new Error('The test_sessions directory resolves outside the project root. Refusing session access.');
  }
  return { sessionsDirectory };
}

async function readSessionFile(filePath: string): Promise<SessionRecord> {
  let contents: string;
  try {
    const details = await lstat(filePath);
    if (!details.isFile() || details.isSymbolicLink()) {
      throw new Error('Session path is not a regular server-owned file.');
    }
    contents = await readFile(filePath, 'utf8');
  } catch (error) {
    if (isMissing(error)) throw error;
    throw new Error(`Could not read session file ${filePath}: ${errorMessage(error)}`);
  }
  try {
    const parsed = sessionFileSchema.parse(JSON.parse(contents));
    return { summary: summarize(parsed.state), state: parsed.state, snapshots: parsed.snapshots };
  } catch (error) {
    throw new Error(`Session file ${filePath} is damaged or has an unsupported format: ${errorMessage(error)}. Start a new session and delete this one; hand edits are unsupported.`);
  }
}

async function writeNewSession(directory: string, filePath: string, session: SessionRecord): Promise<void> {
  const temporaryPath = resolve(directory, `.${randomUUID()}.tmp`);
  const serialized = JSON.stringify(session, null, 2) + '\n';
  try {
    await writeFile(temporaryPath, serialized, { encoding: 'utf8', flag: 'wx' });
    await link(temporaryPath, filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`Session file ${filePath} already exists. Inspect it before creating another session.`);
    }
    throw new Error(`Could not save session file ${filePath}: ${errorMessage(error)}`);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
