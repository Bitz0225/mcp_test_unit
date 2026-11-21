import * as z from 'zod/v4';
import { lstat, writeFile } from 'node:fs/promises';
import { identifierSchema, loadSession, phaseError, saveSession } from '../sessionStore.js';
import { checkedTestFile } from '../testProtection.js';
import { fileKey, snapshotKey } from '../paths.js';
import { active, requireApprovedSnapshots, result } from './shared.js';

export const writeTestInputSchema = identifierSchema.extend({ content: z.string() });

export async function writeTestFile(root: string, raw: unknown) {
  const { identifier, content } = writeTestInputSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (session.state.phase !== 'red' && !(session.state.phase === 'green' && session.state.behaviors.find((item) => item.id === session.state.activeBehaviorId)?.kind === 'repair')) throw phaseError(session, 'write_test_file', 'red or an active repair in green');
  if (session.state.planLocked !== true) throw new Error('The plan is not human-approved. No test file was written.');
  requireApprovedSnapshots(session);
  const behavior = active(session);
  const directory = session.state.configuration.testDirectory ?? 'test';
  const boundKey = snapshotKey(session.snapshots, behavior.filePath);
  // requireApprovedSnapshots above guarantees every bound file has an approval snapshot.
  if (boundKey === undefined) throw new Error('Internal error: the bound test file has no approval snapshot.');
  const before = session.snapshots[boundKey];
  const configuration = session.state.configuration;
  if (configuration.guarantees === 'full' && !fileKey(behavior.filePath).endsWith('_test.dart')) throw new Error('Dart/Flutter writes require a *_test.dart bound file.');
  if (configuration.guarantees === 'reduced' && before === null && !session.state.relatedTestFiles.some((path) => fileKey(path) === fileKey(behavior.filePath)) && (!configuration.testFileSuffix || !fileKey(behavior.filePath).endsWith(configuration.testFileSuffix.toLowerCase()))) throw new Error('New Generic test file must match the confirmed testFileSuffix, or be a discovered test file.');
  const path = await checkedTestFile(root, directory, behavior.filePath, true);
  // An absent approval snapshot means the file did not exist. A file that appeared since was not written by this cycle and must not be overwritten.
  if (before === null && session.state.writtenThisCycle !== true && await lstat(path).then(() => true, () => false)) throw new Error(`${behavior.filePath} was absent at approval but exists now, and this cycle did not create it. It was not overwritten. Start a fresh session or amend the plan to bind the existing file.`);
  await writeFile(path, content, 'utf8');
  session.state.writtenThisCycle = true;
  await saveSession(root, identifier, session);
  return result(session, { filePath: behavior.filePath, bytesWritten: Buffer.byteLength(content, 'utf8') });
}
