import spawn from 'cross-spawn';
import { resolve } from 'node:path';
import type { TestCommand } from './types.js';

export interface ProcessResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  durationMs: number;
  timedOut: boolean;
  spawnError?: string;
}

export async function runProcess(
  command: TestCommand,
  projectRoot: string,
  timeoutMs: number,
): Promise<ProcessResult> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error('Test run timeout must be a positive integer in milliseconds.');
  }
  if (!command.executable || command.executable.includes('\0') || command.args.some((arg) => arg.includes('\0'))) {
    throw new Error('Test command contains an invalid executable or argument.');
  }

  const cwd = resolve(projectRoot);
  const startedAt = Date.now();

  return new Promise((resolveResult) => {
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let spawnError: string | undefined;
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(command.executable, command.args, {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolveResult({ exitCode: null, stdout, stderr, durationMs: Date.now() - startedAt, timedOut: false, spawnError: error instanceof Error ? error.message : String(error) });
      return;
    }
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout?.setEncoding('utf8').on('data', (chunk: string) => { stdout += chunk; });
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => { stderr += chunk; });
    child.once('error', (error) => { spawnError = error.message; });
    child.once('close', (exitCode) => {
      clearTimeout(timeout);
      resolveResult({
        exitCode,
        stdout,
        stderr,
        durationMs: Date.now() - startedAt,
        timedOut,
        ...(spawnError ? { spawnError } : {}),
      });
    });
  });
}
