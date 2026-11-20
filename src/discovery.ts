import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';
import * as z from 'zod/v4';
import { detectDartProject, listDartTestFiles } from './testRunner/adapter.js';
import { runDartTests, runGenericTests } from './testRunner/run.js';
import type { TestCaseResult, TestRunResult } from './testRunner/types.js';
import { loadSession, saveSession, type SessionRecord } from './sessionStore.js';
import { askConfirmation, type HandlerContext } from './humanDecision.js';

export const identifierSchema = z.object({ identifier: z.string().regex(/^[a-z0-9_]+$/) });
export const configureInputSchema = identifierSchema.extend({
  language: z.string().trim().min(1),
  framework: z.string().trim().min(1),
  testDirectory: z.string().trim().min(1),
  baseCommand: z.object({ executable: z.string().trim().min(1), args: z.array(z.string()) }),
  testFileSuffix: z.string().trim().min(2).regex(/^[^\\/*?<>|:\x00-\x1f]+$/).optional(),
});

type Configuration = {
  status: 'resolved' | 'ambiguous' | 'needs-input';
  language?: string;
  framework?: string;
  testDirectory?: string;
  baseCommand?: { executable: string; args: string[]; source?: 'human-confirmed' };
  guarantees?: 'full' | 'reduced';
  evidence?: string[];
  candidates?: string[];
  testFileSuffix?: string;
};

function config(session: SessionRecord): Configuration {
  return session.state.configuration as Configuration;
}

function phaseError(session: SessionRecord, tool: string): Error {
  return new Error(`Session is in ${session.state.phase}. ${tool} is only allowed in discover. Next: ${session.summary.nextStep}`);
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`);
}

async function checkedPath(root: string, value: string, directory: boolean): Promise<string> {
  if (isAbsolute(value) || value.includes('..') || /^[a-z]:/i.test(value)) throw new Error('Path must be relative and inside the project root.');
  const canonicalRoot = await realpath(root);
  const candidate = await realpath(resolve(canonicalRoot, value));
  if (!inside(canonicalRoot, candidate)) throw new Error('Path resolves outside the project root.');
  const details = await lstat(candidate);
  if (directory ? !details.isDirectory() : !details.isFile()) throw new Error(`Expected an existing ${directory ? 'directory' : 'file'} inside the project root.`);
  return candidate;
}

function relativePath(root: string, path: string): string {
  return relative(root, path).replace(/\\/g, '/');
}

async function allFiles(directory: string): Promise<string[]> {
  const found: string[] = [];
  async function visit(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = resolve(path, entry.name);
      if (entry.isDirectory()) await visit(child);
      else if (entry.isFile()) found.push(child);
    }
  }
  await visit(directory);
  return found.sort();
}

function declaredUnitNames(source: string): string[] {
  // Source names are provisional; the structured baseline supplies runtime group-qualified names.
  return [...source.matchAll(/\btest\s*\(\s*(['"])(.*?)\1/g)].map((match) => match[2]!);
}

export function runtimeUnitNames(tests: TestCaseResult[], filePath: string): string[] {
  return [...new Set(tests.filter((test) =>
    !test.outOfScope &&
    !/^loading\s+.+_test\.dart$/i.test(test.name) &&
    test.filePath?.replace(/\\/g, '/').toLowerCase() === filePath.replace(/\\/g, '/').toLowerCase(),
  ).map((test) => test.name))].sort();
}

export async function findRelatedTests(projectRoot: string, identifier: string): Promise<object> {
  const session = await loadSession(projectRoot, identifier);
  if (session.state.phase !== 'discover') throw phaseError(session, 'find_related_tests');
  const root = await realpath(projectRoot);
  const target = await checkedPath(root, session.state.target.path, false);
  const dart = await detectDartProject(root);
  const hint = session.state.target.frameworkHint?.toLowerCase();
  const languageHint = session.state.target.languageHint?.toLowerCase();
  let configuration = config(session);
  if (configuration.evidence?.includes('human-provided configuration')) {
    await checkedPath(root, configuration.testDirectory!, true);
  } else if (dart && extname(target).toLowerCase() === '.dart' && (!hint || hint === dart.framework) && (!languageHint || languageHint === 'dart')) {
    const testDir = await checkedPath(root, 'test', true).catch(() => undefined);
    configuration = testDir ? {
      status: 'resolved', language: 'dart', framework: dart.framework,
      testDirectory: 'test', baseCommand: { executable: dart.framework, args: ['test'] },
      guarantees: 'full', evidence: ['pubspec.yaml dependency', 'test/ directory', ...(hint ? ['task framework hint'] : [])],
    } : { status: 'needs-input', evidence: ['pubspec.yaml dependency', 'test/ directory is missing'] };
  } else if (dart) {
    configuration = { status: 'ambiguous', candidates: [dart.framework, ...(hint ? [hint] : []), ...(languageHint ? [languageHint] : [])], evidence: ['Target path or task hint conflicts with pubspec.yaml. Ask the human to resolve it.'] };
  } else {
    configuration = { status: 'needs-input', evidence: ['No supported project manifest identified. Ask the human for language, framework, test directory, and base command.'] };
  }

  const related: { filePath: string; testNames: string[] }[] = [];
  const snapshots: Record<string, string> = {};
  if (configuration.status === 'resolved') {
    const testDir = await checkedPath(root, configuration.testDirectory!, true);
    const files = configuration.guarantees === 'full' ? await listDartTestFiles(testDir) : await allFiles(testDir);
    const targetRel = relativePath(root, target);
    const mirror = `test/${targetRel.replace(/^lib\//i, '').replace(/\.dart$/i, '_test.dart')}`.toLowerCase();
    for (const file of files) {
      const canonical = await realpath(file);
      if (!inside(root, canonical) || !inside(testDir, canonical)) continue;
      const path = relativePath(root, canonical);
      const source = await readFile(canonical, 'utf8');
      const isMirror = path.toLowerCase() === mirror;
      const importsTarget = source.replace(/\\/g, '/').toLowerCase().includes(targetRel.toLowerCase());
      if (!isMirror && !importsTarget) continue;
      const names = configuration.guarantees === 'full' ? declaredUnitNames(source) : [];
      if (configuration.guarantees === 'full' && !/\btest\s*\(/.test(source)) continue;
      related.push({ filePath: path, testNames: names });
      snapshots[path] = source;
    }
  }
  session.state.configuration = configuration;
  session.state.relatedTestFiles = related.map((entry) => entry.filePath);
  session.state.mode = related.length ? 'alter' : 'new';
  session.state.relatedTests = related;
  session.state.discoveryComplete = configuration.status === 'resolved';
  session.snapshots = snapshots;
  await saveSession(root, identifier, session);
  return { currentPhase: session.state.phase, nextStep: session.summary.nextStep, configuration, mode: session.state.mode, relatedTests: related, ...(configuration.guarantees === 'reduced' ? { note: 'Reduced guarantees: test names and failure classification require AI review.' } : {}) };
}

export async function configureSession(projectRoot: string, raw: unknown, ctx?: HandlerContext): Promise<object> {
  const input = configureInputSchema.parse(raw);
  const session = await loadSession(projectRoot, input.identifier);
  if (session.state.phase !== 'discover') throw phaseError(session, 'configure_session');
  const root = await realpath(projectRoot);
  const testDirectory = await checkedPath(root, input.testDirectory, true);
  if (extname(input.baseCommand.executable) === '.sh' || input.baseCommand.executable.includes('\0') || input.baseCommand.args.some((arg) => arg.includes('\0'))) throw new Error('Base command contains an unsupported executable or argument. Ask the human for a safe test command.');
  const framework = input.framework.toLowerCase();
  const full = input.language.toLowerCase() === 'dart' && (framework === 'dart' || framework === 'flutter');
  if (full && input.testFileSuffix) throw new Error('testFileSuffix is only used for Generic configuration. Remove it for Dart/Flutter.');
  if (full && (input.baseCommand.executable !== framework || input.baseCommand.args.join(' ') !== 'test')) throw new Error(`The ${framework} adapter requires the base command ${framework} test. Ask the human to confirm that command.`);
  if (!full) {
    const command = [input.baseCommand.executable, ...input.baseCommand.args].join(' ');
    if (!(await askConfirmation(ctx, `Confirm the Generic test command the server may run for this session (exit code only, reduced guarantees):\n\n${command}`))) throw new Error('The human did not confirm the Generic base command. Nothing was recorded. Ask the human for the correct command and call configure_session again.');
  }
  session.state.configuration = {
    status: 'resolved', language: input.language.toLowerCase(), framework,
    testDirectory: relativePath(root, testDirectory),
    baseCommand: { ...input.baseCommand, source: 'human-confirmed' },
    guarantees: full ? 'full' : 'reduced', evidence: ['human-provided configuration'],
    ...(!full && input.testFileSuffix ? { testFileSuffix: input.testFileSuffix } : {}),
  };
  session.state.discoveryComplete = false;
  await saveSession(root, input.identifier, session);
  return { currentPhase: session.state.phase, nextStep: 'Call find_related_tests to scan with the confirmed configuration.', configuration: session.state.configuration, ...(full ? {} : { note: 'Reduced guarantees: Generic mode uses exit-code results and cannot run a single test.' }) };
}

export async function runBaseline(projectRoot: string, identifier: string): Promise<object> {
  const session = await loadSession(projectRoot, identifier);
  if (session.state.phase !== 'discover') throw phaseError(session, 'run_tests');
  const configuration = config(session);
  if (!session.state.discoveryComplete || configuration.status !== 'resolved') throw new Error('Discovery and configuration must be resolved first. Next: call find_related_tests or configure_session.');
  if (session.state.baseline) throw new Error('The whole-suite baseline is already recorded. Next: continue the discovery workflow.');
  const root = await realpath(projectRoot);
  const result: TestRunResult = configuration.guarantees === 'full'
    ? await runDartTests({ framework: configuration.framework as 'dart' | 'flutter', projectRoot: root, testDirectory: await checkedPath(root, configuration.testDirectory!, true) })
    : await runGenericTests(root, { ...configuration.baseCommand!, source: 'human-confirmed' });
  if (result.timedOut || result.exitCode === null || (configuration.guarantees === 'full' && (!result.tests.length || result.errors.some((error) => /Unrecognized test-runner output|JSON test stream ended/.test(error))))) throw new Error(`Baseline could not be understood or completed: ${result.errors.join('; ') || 'runner timed out or did not return test results'}. Fix the test runner and call run_tests again.`);
  const related = session.state.relatedTests as { filePath: string; testNames: string[] }[];
  if (configuration.guarantees === 'full') {
    for (const entry of related) {
      const runtime = runtimeUnitNames(result.tests, entry.filePath);
      if (runtime.length) entry.testNames = runtime;
    }
  }
  session.state.baseline = result;
  session.state.reference = result;
  session.state.relatedTests = related;
  session.state.phase = 'propose';
  await saveSession(root, identifier, session);
  return { currentPhase: session.state.phase, nextStep: session.summary.nextStep, baseline: result, relatedTests: related, ...(configuration.guarantees === 'reduced' ? { note: 'Reduced guarantees: Generic mode reports exit code only.' } : {}) };
}
