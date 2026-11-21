import { readFile, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { within } from '../paths.js';
import { fileURLToPath } from 'node:url';
import type { DartProject } from './adapter.js';
import type { TestCaseResult } from './types.js';

const WIDGET_WARNING = 'Out-of-scope widget test failed';
/** Keeps only the out-of-scope widget-test warnings, which are listed in the final summary and never block. */
export const widgetWarnings = (warnings: string[]): string[] => warnings.filter((warning) => warning.includes(WIDGET_WARNING));

export async function markWidgetTests(
  project: DartProject,
  tests: TestCaseResult[],
): Promise<string[]> {
  const declarationsByFile = new Map<string, Map<number, Set<'test' | 'testWidgets'>>>();

  for (const path of new Set(tests.map((test) => test.filePath).filter((path): path is string => !!path))) {
    const file = await resolveTestFile(project, path);
    if (!file) continue;
    try {
      const source = await readFile(file, 'utf8');
      declarationsByFile.set(pathKey(file), declarationLines(source));
    } catch {
      // Unknown source means the test remains in scope, as required by the safe default.
    }
  }

  const warnings: string[] = [];
  for (const test of tests) {
    if (!test.filePath || test.line === undefined) continue;
    const file = await resolveTestFile(project, test.filePath);
    if (!file) continue;
    const kindAtLine = declarationsByFile.get(pathKey(file))?.get(test.line);
    if (!kindAtLine || kindAtLine.size !== 1 || !kindAtLine.has('testWidgets')) continue;

    test.outOfScope = true;
    if (test.status === 'failed') {
      warnings.push(`${WIDGET_WARNING}: ${test.name}`);
    }
  }

  return warnings;
}

function declarationLines(source: string): Map<number, Set<'test' | 'testWidgets'>> {
  const declarations = new Map<number, Set<'test' | 'testWidgets'>>();
  const calls = /\b(testWidgets|test)\s*\(/g;

  for (const match of source.matchAll(calls)) {
    const line = source.slice(0, match.index).split(/\r?\n/).length;
    const kind = match[1] as 'test' | 'testWidgets';
    const kinds = declarations.get(line) ?? new Set<'test' | 'testWidgets'>();
    kinds.add(kind);
    declarations.set(line, kinds);
  }

  return declarations;
}

async function resolveTestFile(project: DartProject, path: string): Promise<string | undefined> {
  let candidate: string;
  try {
    candidate = path.startsWith('file:') ? resolve(fileURLToPath(path)) : resolve(project.projectRoot, path);
    candidate = await realpath(candidate);
    const [root, testDirectory] = await Promise.all([
      realpath(project.projectRoot),
      realpath(project.testDirectory),
    ]);
    if (!within(root, candidate) || !within(testDirectory, candidate)) return undefined;
  } catch {
    return undefined;
  }
  return candidate;
}

function pathKey(path: string): string {
  const normalized = resolve(path);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}
