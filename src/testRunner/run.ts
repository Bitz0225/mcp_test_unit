import { parseDartJson } from './dartJson.js';
import { runProcess } from './process.js';
import type { DartProject } from './adapter.js';
import type { HumanConfirmedCommand, TestRunResult, TestScope } from './types.js';
import { buildDartCommand } from './adapter.js';
import { markWidgetTests } from './widgets.js';
import { DEFAULT_TEST_TIMEOUT_MS } from './types.js';
import { isAbsolute, relative, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { realpath } from 'node:fs/promises';

export function normalizeRunnerLocation(projectRoot: string, raw: string): string {
  let location = raw;
  try {
    if (raw.startsWith('file:')) {
      const url = new URL(raw);
      location = /^\/[a-z]:\//i.test(url.pathname) ? decodeURIComponent(url.pathname.slice(1)) : fileURLToPath(url);
    }
    else location = decodeURIComponent(raw);
  } catch {
    return raw.replace(/\\/g, '/');
  }
  const windows = win32.isAbsolute(location) && /^[a-z]:/i.test(location);
  const path = windows ? win32.relative(win32.resolve(projectRoot), location) : isAbsolute(location) ? relative(resolve(projectRoot), location) : location;
  return path.replace(/\\/g, '/');
}

export async function runDartTests(
  project: DartProject,
  scope: TestScope = {},
): Promise<TestRunResult> {
  const command = await buildDartCommand(project, scope);
  const process = await runProcess(command, project.projectRoot, DEFAULT_TEST_TIMEOUT_MS);
  const parsed = parseDartJson(process.stdout);
  const errors = [...parsed.errors];
  // The runner reports real paths; a symlinked root (macOS /var -> /private/var) must be resolved the same way.
  const root = await realpath(project.projectRoot).catch(() => project.projectRoot);
  for (const test of parsed.tests) {
    if (test.filePath) test.filePath = normalizeRunnerLocation(root, test.filePath);
  }
  const warnings = await markWidgetTests(project, parsed.tests);
  if (process.spawnError) errors.push(process.spawnError);
  if (process.stderr.trim()) {
    (process.exitCode === 0 ? warnings : errors).push(process.stderr.trim());
  }
  if (!parsed.tests.length && process.exitCode !== 0 && !process.timedOut) {
    errors.push('The test runner exited before returning per-test results.');
  }

  const tests = process.timedOut
    ? [{ name: 'test runner', status: 'failed' as const, failureKind: 'timeout' as const }]
    : parsed.tests;
  if (!process.timedOut && !parsed.completed) {
    errors.push('The JSON test stream ended without a completion event.');
  }

  return {
    framework: project.framework,
    guarantees: 'full',
    exitCode: process.exitCode,
    timedOut: process.timedOut,
    durationMs: process.durationMs,
    tests,
    errors,
    warnings,
  };
}

export async function runGenericTests(
  projectRoot: string,
  humanConfirmedCommand: HumanConfirmedCommand,
): Promise<TestRunResult> {
  const process = await runProcess(humanConfirmedCommand, projectRoot, DEFAULT_TEST_TIMEOUT_MS);
  const success = !process.timedOut && !process.spawnError && process.exitCode === 0;

  return {
    framework: 'generic',
    guarantees: 'reduced',
    exitCode: process.exitCode,
    timedOut: process.timedOut,
    durationMs: process.durationMs,
    tests: [{
      name: 'test suite',
      status: success ? 'passed' : 'failed',
      ...(!success ? { failureKind: process.timedOut ? 'timeout' as const : 'unknown' as const } : {}),
      ...(process.stderr.trim() ? { message: process.stderr.trim() } : {}),
    }],
    errors: process.spawnError ? [process.spawnError] : [],
    warnings: ['Reduced guarantees: results are based on the command exit code; failure classification and single-test runs are unavailable.'],
  };
}

