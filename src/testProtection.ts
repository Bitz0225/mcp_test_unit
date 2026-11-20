import { lstat, mkdir, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { TestCaseResult, TestRunResult } from './testRunner/types.js';

export type Snapshot = string | null;

export function fileKey(path: string): string {
  return (path.startsWith('file:') ? fileURLToPath(path) : path).replace(/\\/g, '/').toLowerCase();
}
// A leading byte-order mark is an encoding detail, not a content change; line endings are normalized too.
const normalizeText = (text: string): string => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
export function normalizedLines(text: string): string[] { return normalizeText(text).split('\n'); }
export function unchanged(before: Snapshot, after: Snapshot): boolean {
  return before === null || after === null ? before === after : normalizeText(before) === normalizeText(after);
}
export function additionOnly(before: Snapshot, after: Snapshot): boolean {
  if (before === null) return after !== null;
  if (after === null) return false;
  const oldLines = normalizedLines(before);
  const newLines = normalizedLines(after);
  // A final newline terminates the last line; it is not a line that must stay last.
  if (oldLines.at(-1) === '') oldLines.pop();
  if (newLines.at(-1) === '') newLines.pop();
  let index = 0;
  for (const line of newLines) if (line === oldLines[index]) index++;
  return index === oldLines.length;
}

function within(parent: string, child: string): boolean {
  const from = relative(parent.toLowerCase(), child.toLowerCase());
  return !isAbsolute(from) && from !== '..' && !from.startsWith(`..${sep}`);
}

export async function checkedTestFile(projectRoot: string, testDirectory: string, filePath: string, createParents = false): Promise<string> {
  const normalized = filePath.replace(/\\/g, '/');
  if (isAbsolute(filePath) || win32.isAbsolute(filePath) || normalized.startsWith('/') || normalized.split('/').some((part) => !part || part === '.' || part === '..')) throw new Error('Bound test file must be a normalized relative path.');
  // Windows treats a colon as an alternate data stream and ignores trailing dots and spaces, so these would alias other files.
  if (normalized.split('/').some((part) => /[:<>"|?*\x00-\x1f]/.test(part) || /[. ]$/.test(part))) throw new Error('Bound test file path contains characters that are not allowed (colon, wildcard, control character, or a trailing dot or space).');
  const root = await realpath(projectRoot);
  const tests = await realpath(resolve(root, testDirectory));
  const target = resolve(root, normalized);
  if (!within(root, tests) || !within(tests, target)) throw new Error('Bound test file is outside the configured test directory.');
  const parts = relative(tests, target).split(sep);
  let parent = tests;
  let parentMissing = false;
  for (const part of parts.slice(0, -1)) {
    parent = resolve(parent, part);
    if (parentMissing) continue;
    const details = await lstat(parent).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    if (!details && createParents) await mkdir(parent);
    else if (!details) { parentMissing = true; continue; }
    else if (!details.isDirectory() || details.isSymbolicLink()) throw new Error('Bound test file parent is not a regular directory.');
    if (!within(tests, await realpath(parent))) throw new Error('Bound test file parent resolves outside the test directory.');
  }
  const details = await lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (details && (!details.isFile() || details.isSymbolicLink())) throw new Error('Bound test file is not a regular file.');
  return target;
}

export async function readTestSnapshot(projectRoot: string, testDirectory: string, filePath: string): Promise<Snapshot> {
  const target = await checkedTestFile(projectRoot, testDirectory, filePath);
  return readFile(target, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

function resultKey(test: TestCaseResult): string | undefined {
  if (!test.filePath) return undefined;
  return `${fileKey(test.filePath)}\0${test.name}`;
}

export interface ReferenceImpact { filePath: string; name: string; reason: string; status: 'failed' | 'skipped' | 'missing'; previouslyPassed: boolean }

export function referenceImpacts(reference: TestRunResult, current: TestRunResult, active?: { filePath: string; name: string }): ReferenceImpact[] {
  const findings: ReferenceImpact[] = [];
  const old = new Map(reference.tests.filter((test) => !test.outOfScope).map((test) => [resultKey(test), test]));
  const now = new Map(current.tests.filter((test) => !test.outOfScope).map((test) => [resultKey(test), test]));
  for (const [key, prior] of old) {
    if (!key || prior.status !== 'passed') continue;
    const present = now.get(key);
    if (!present || present.status !== 'passed') findings.push({ filePath: prior.filePath!, name: prior.name, reason: `${prior.name}: previously passed, now ${present?.status ?? 'missing'}`, status: present?.status === 'failed' || present?.status === 'skipped' ? present.status : 'missing', previouslyPassed: true });
  }
  for (const [key, test] of now) {
    const activeFile = active && fileKey(active.filePath);
    const testFile = test.filePath && fileKey(test.filePath);
    const isActive = activeFile && testFile && test.name === active.name && testFile === activeFile;
    if (!key || old.has(key) || test.status !== 'failed' || isActive) continue;
    findings.push({ filePath: test.filePath!, name: test.name, reason: `${test.name}: new failing test`, status: 'failed', previouslyPassed: false });
  }
  return findings;
}

export function compareReference(reference: TestRunResult, current: TestRunResult, active?: { filePath: string; name: string }): string[] {
  return referenceImpacts(reference, current, active).map((impact) => impact.reason);
}

export function inconclusive(result: TestRunResult): boolean {
  return result.timedOut || result.exitCode === null
    || (result.guarantees === 'full' && result.tests.some((test) => !test.filePath && !/^loading\s/i.test(test.name)))
    || result.errors.some((error) => /Unrecognized test-runner output|JSON test stream ended|exited before returning per-test results|spawn/i.test(error));
}
