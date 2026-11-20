export type TestStatus = 'passed' | 'failed' | 'skipped';

export const DEFAULT_TEST_TIMEOUT_MS = 5 * 60 * 1000;

export type FailureKind = 'assertion' | 'runtime' | 'setup' | 'timeout' | 'unknown';

export interface TestCaseResult {
  name: string;
  filePath?: string;
  line?: number;
  status: TestStatus;
  failureKind?: FailureKind;
  message?: string;
  /** First lines of the stack trace of a runtime error; used to decide where the exception originated. */
  stackTrace?: string;
  outOfScope?: boolean;
}

export interface TestRunResult {
  framework: 'dart' | 'flutter' | 'generic';
  guarantees: 'full' | 'reduced';
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  tests: TestCaseResult[];
  errors: string[];
  warnings: string[];
}

export interface TestCommand {
  executable: string;
  args: string[];
}

export interface HumanConfirmedCommand extends TestCommand {
  source: 'human-confirmed';
}

export interface TestScope {
  filePath?: string;
  testName?: string;
}

export interface DartTestEvent {
  type: string;
  [key: string]: unknown;
}
