import { readFile, realpath, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { within } from './paths.js';

/**
 * Reads the target source file. The one place that checks the real path (symlinks resolved) stays inside the
 * project root, shared by `sourceHash` and `suggest_test_data`. With `maxBytes`, an oversized file is refused before reading.
 */
export async function readTargetSource(root: string, path: string, maxBytes?: number): Promise<Buffer> {
  const project = await realpath(root);
  const target = await realpath(resolve(project, path));
  if (!within(project.toLowerCase(), target.toLowerCase())) throw new Error('Target source file resolves outside the project root.');
  if (maxBytes !== undefined && (await stat(target)).size > maxBytes) throw new Error(`Target source file is larger than ${maxBytes} bytes and is not read.`);
  return readFile(target);
}
