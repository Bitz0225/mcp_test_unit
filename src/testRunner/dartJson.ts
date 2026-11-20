import type { DartTestEvent, FailureKind, TestCaseResult } from './types.js';

export interface ParsedDartRun {
  tests: TestCaseResult[];
  errors: string[];
  completed: boolean;
}

export function parseDartJson(stdout: string): ParsedDartRun {
  const suites = new Map<number, string>();
  const tests = new Map<number, TestCaseResult>();
  const errors: string[] = [];
  let completed = false;

  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;

    let event: DartTestEvent;
    try {
      event = JSON.parse(line) as DartTestEvent;
    } catch {
      errors.push(`Unrecognized test-runner output: ${line.slice(0, 300)}`);
      continue;
    }

    if (event.type === 'suite' && isRecord(event.suite)) {
      const id = numberField(event.suite, 'id');
      const path = stringField(event.suite, 'path');
      if (id !== undefined && path) suites.set(id, path);
    } else if (event.type === 'testStart' && isRecord(event.test)) {
      const id = numberField(event.test, 'id');
      const name = stringField(event.test, 'name');
      const suiteId = numberField(event.test, 'suiteID');
      const line = numberField(event.test, 'line');
      const testUrl = stringField(event.test, 'url');
      if (id !== undefined && name) {
        tests.set(id, {
          name,
          filePath: testUrl ?? (suiteId === undefined ? undefined : suites.get(suiteId)),
          ...(line !== undefined ? { line } : {}),
          status: 'failed',
        });
      }
    } else if (event.type === 'error') {
      const id = numberField(event, 'testID');
      const message = stringField(event, 'error') ?? 'Test runner reported an error.';
      if (id !== undefined && tests.has(id)) {
        const test = tests.get(id)!;
        test.status = 'failed';
        test.message = appendMessage(test.message, message);
        const kind = classifyFailure(message, event.isFailure === true, test.name);
        // The first error decides; a later teardown error must not turn an assertion failure into something else.
        if (test.failureKind !== 'assertion' && !(test.failureKind && test.failureKind !== 'unknown' && kind === 'unknown')) test.failureKind = kind;
        const trace = stringField(event, 'stackTrace');
        if (kind === 'runtime' && trace && !test.stackTrace) test.stackTrace = trace.split(/\r?\n/).slice(0, 8).join('\n');
      } else {
        errors.push(message);
      }
    } else if (event.type === 'testDone') {
      const id = numberField(event, 'testID');
      if (id === undefined || !tests.has(id)) continue;

      const test = tests.get(id)!;
      if (event.skipped === true) test.status = 'skipped';
      else if (event.result === 'success') test.status = 'passed';
      else test.status = 'failed';

      if (test.status === 'failed' && !test.failureKind) {
        test.failureKind = 'unknown';
      }
    } else if (event.type === 'done') {
      completed = true;
    }
  }

  return { tests: [...tests.values()], errors, completed };
}

function classifyFailure(message: string, isAssertion: boolean, testName: string): FailureKind {
  if (isAssertion) return 'assertion';
  if (/timed?\s*out|timeout/i.test(message)) return 'timeout';
  if (/^loading\s|compile|failed to load|could not load|cannot load|bad import/i.test(`${testName} ${message}`)) {
    return 'setup';
  }
  // Not a failed expectation, a load error or a timeout: an exception thrown while the test ran (UnimplementedError, StateError, ...).
  return 'runtime';
}

function appendMessage(previous: string | undefined, next: string): string {
  return previous ? `${previous}\n${next}` : next;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function numberField(record: Record<string, unknown>, key: string): number | undefined {
  return typeof record[key] === 'number' ? record[key] as number : undefined;
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  return typeof record[key] === 'string' ? record[key] as string : undefined;
}
