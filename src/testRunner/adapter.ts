import { readFile, readdir, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { within } from '../paths.js';
import type { TestCommand, TestScope } from './types.js';

export type SupportedFramework = 'dart' | 'flutter';

/** Narrows a configured framework name; Full mode is only resolved for dart or flutter. */
export function supportedFramework(framework: string | undefined): SupportedFramework {
  if (framework !== 'dart' && framework !== 'flutter') throw new Error(`Full mode needs framework dart or flutter, not ${framework}.`);
  return framework;
}

export interface DartProject {
  framework: SupportedFramework;
  projectRoot: string;
  testDirectory: string;
}

export async function detectDartProject(projectRoot: string): Promise<DartProject | null> {
  const root = resolve(projectRoot);
  const manifestPath = resolve(root, 'pubspec.yaml');
  let manifest: string;

  try {
    manifest = await readFile(manifestPath, 'utf8');
  } catch {
    return null;
  }

  const dependencies = yamlSection(manifest, 'dependencies');
  const devDependencies = yamlSection(manifest, 'dev_dependencies');
  const usesFlutter = /^\s{2,}flutter:\s*\r?\n\s{4,}sdk:\s*flutter\s*(?:#.*)?$/m.test(dependencies);
  const usesDartTest = /^\s{2,}test:\s*(?:[^#\r\n].*)?$/m.test(devDependencies);
  if (!usesFlutter && !usesDartTest) return null;

  return {
    framework: usesFlutter ? 'flutter' : 'dart',
    projectRoot: root,
    testDirectory: resolve(root, 'test'),
  };
}

/** Package names under `dev_dependencies` in pubspec.yaml, sorted; `null` when the manifest is missing or unreadable. */
export async function readDevDependencies(projectRoot: string): Promise<string[] | null> {
  let manifest: string;
  try {
    manifest = await readFile(resolve(projectRoot, 'pubspec.yaml'), 'utf8');
  } catch {
    return null;
  }
  const names = [...yamlSection(manifest, 'dev_dependencies').matchAll(/^ {2}([A-Za-z_][\w]*):/gm)].map((match) => match[1]!);
  return [...new Set(names)].sort();
}

export async function buildDartCommand(project: DartProject, scope: TestScope = {}): Promise<TestCommand> {
  const args = project.framework === 'flutter' ? ['test', '--machine'] : ['test', '--reporter', 'json'];

  if (scope.filePath) args.push(await checkedTestPath(project, scope.filePath));
  if (scope.testName) {
    args.push(project.framework === 'flutter' ? '--plain-name' : '-N', scope.testName);
  }

  return { executable: project.framework, args };
}

export async function listDartTestFiles(testDirectory: string): Promise<string[]> {
  const files: string[] = [];

  async function visit(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile() && entry.name.endsWith('_test.dart')) files.push(path);
    }
  }

  await visit(resolve(testDirectory));
  return files.sort();
}

async function checkedTestPath(project: DartProject, filePath: string): Promise<string> {
  const candidate = resolve(project.projectRoot, filePath);
  if (isAbsolute(filePath) || !candidate.endsWith('_test.dart')) {
    throw new Error('Test file must be a *_test.dart file inside the project test directory.');
  }

  let root: string;
  let testDirectory: string;
  let target: string;
  try {
    [root, testDirectory, target] = await Promise.all([
      realpath(project.projectRoot),
      realpath(project.testDirectory),
      realpath(candidate),
    ]);
  } catch {
    throw new Error('Test file must exist inside the project test directory.');
  }

  if (!within(root, target) || !within(testDirectory, target)) {
    throw new Error('Test file must be inside the project test directory.');
  }
  return relative(root, target);
}

function yamlSection(source: string, name: string): string {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^${name}:\\s*(?:#.*)?$`).test(line));
  if (start < 0) return '';

  const section: string[] = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (/^\S/.test(line) && !/^\s*(?:#|$)/.test(line)) break;
    section.push(line);
  }
  return section.join('\n');
}
