import { link, lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep, posix, win32 } from 'node:path';
import { randomUUID } from 'node:crypto';
import * as z from 'zod/v4';

export const createSessionInputSchema = z.object({
  title: z.string().trim().min(1),
  requirements: z.string().trim().min(1),
  targetPath: z.string().trim().min(1),
  languageHint: z.string().trim().min(1).optional(),
  frameworkHint: z.string().trim().min(1).optional(),
});

export type CreateSessionInput = z.infer<typeof createSessionInputSchema>;

const stateSchema = z.object({
  title: z.string(),
  requirements: z.string(),
  target: z.object({
    path: z.string(),
    languageHint: z.string().optional(),
    frameworkHint: z.string().optional(),
  }),
  phase: z.enum(['discover', 'propose', 'approval', 'ready', 'red', 'green', 'refactor', 'done']),
  configuration: z.object({ status: z.enum(['resolved', 'ambiguous', 'needs-input']) }).passthrough(),
  relatedTestFiles: z.array(z.string()),
  behaviors: z.array(z.record(z.string(), z.unknown())),
}).passthrough();

const sessionFileSchema = z.object({
  summary: z.unknown(),
  state: stateSchema,
  snapshots: z.record(z.string(), z.string().nullable()),
});

export type SessionState = z.infer<typeof stateSchema>;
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
  snapshots: Record<string, string | null>;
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
    if (samePath(existing.state.target.path, targetPath)) {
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
    plan: [],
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
  if (!/^[a-z0-9_]+$/.test(identifier) || identifier.includes('..')) {
    throw new Error('Invalid session identifier. Use the identifier returned by create_session.');
  }
  const { sessionsDirectory } = await getSessionsDirectory(projectRoot, false);
  return readSessionFile(resolve(sessionsDirectory, `${identifier}.json`));
}

export async function saveSession(projectRoot: string, identifier: string, session: SessionRecord): Promise<void> {
  const current = await loadSession(projectRoot, identifier);
  if (current.state.target.path !== session.state.target.path) throw new Error('Session target cannot change.');
  const { sessionsDirectory } = await getSessionsDirectory(projectRoot, false);
  const filePath = resolve(sessionsDirectory, `${identifier}.json`);
  const temporaryPath = resolve(sessionsDirectory, `.${randomUUID()}.tmp`);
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
  if (!/^[a-z0-9_]+$/.test(identifier) || identifier.includes('..')) {
    throw new Error('Invalid session identifier. Use the identifier returned by create_session.');
  }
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
    behaviorStatuses: state.behaviors.map((behavior) => typeof behavior.status === 'string' ? behavior.status : 'pending'),
    nextStep: state.phase === 'discover'
      ? state.baseline ? 'Discovery is complete; call get_applicable_standards.'
        : state.configuration.status !== 'resolved' ? 'Call find_related_tests, then ask the human for unresolved configuration and call configure_session.'
          : state.discoveryComplete ? 'Call run_tests to record the whole-suite baseline.'
            : 'Call find_related_tests to discover related tests and project configuration.'
      : state.phase === 'propose' ? state.coverageReport ? 'Call suggest_additional_tests to compile the accepted report.' : state.standardsRequested ? 'Call submit_coverage_report with the filtered checklist.' : 'Call get_applicable_standards.'
        : state.phase === 'approval' ? 'Present the approval view to the human, then call approve_plan with their decision.'
          : state.phase === 'ready' ? 'Call start_cycle for the next approved behavior.'
            : state.phase === 'red' ? 'Write the bound test file, then call verify_red.'
              : state.phase === 'green' ? 'Implement the behavior, then call verify_green.'
                : state.phase === 'refactor' ? 'Call verify_refactor after cleanup.'
                  : 'The session is done; the final summary was returned once and the session file is removed.',
  };
}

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

function samePath(left: string, right: string): boolean {
  return left.replace(/\\/g, '/').toLowerCase() === right.toLowerCase();
}

async function getSessionsDirectory(projectRoot: string, create: boolean): Promise<{ sessionsDirectory: string }> {
  const root = await realpath(resolve(projectRoot));
  const requested = resolve(root, 'test_sessions');
  if (create) await mkdir(requested, { recursive: true });
  const sessionsDirectory = await realpath(requested).catch((error: unknown) => {
    if (isMissing(error)) throw new Error('No session directory exists for this project. Create a session first.');
    throw error;
  });
  const fromRoot = relative(root, sessionsDirectory);
  if (isAbsolute(fromRoot) || fromRoot === '..' || fromRoot.startsWith(`..${sep}`)) {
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
    throw new Error(`Session file ${filePath} is damaged or has an unsupported format: ${errorMessage(error)}`);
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
