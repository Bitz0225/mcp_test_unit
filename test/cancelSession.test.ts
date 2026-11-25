import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { McpServer } from '@modelcontextprotocol/server';
import { registerCancelSessionTool } from '../src/tools/cancelSession.ts';
import { registerCreateSessionTool } from '../src/tools/createSession.ts';
import { confirms, declines, questions, registeredTool } from './helpers.ts';

async function withSession(action: (root: string, cancel: ReturnType<typeof registeredTool>) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'mcp-cancel-'));
  try {
    const server = new McpServer({ name: 'cancel-test', version: '1.0.0' });
    registerCreateSessionTool(server, root);
    registerCancelSessionTool(server, root);
    await registeredTool(server, 'create_session').handler({ title: 'Example', requirements: 'It works.', targetPath: 'lib/example.dart' });
    await action(root, registeredTool(server, 'cancel_session'));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
const file = (root: string) => join(root, 'test_sessions', 'example_test.json');
const body = (result: { content: { text: string }[] }) => JSON.parse(result.content[0].text);

test('cancel asks the human first and deletes nothing until they confirm', async () => {
  await withSession(async (root, cancel) => {
    const ask = await cancel.handler({ identifier: 'example_test' });
    assert.equal(questions(ask).length, 1);
    await readFile(file(root));
  });
});

test('a declined cancel keeps the session file', async () => {
  await withSession(async (root, cancel) => {
    assert.equal(body(await cancel.handler({ identifier: 'example_test' }, declines())).cancelled, false);
    await readFile(file(root));
  });
});

test('a confirmed cancel deletes only the session file', async () => {
  await withSession(async (root, cancel) => {
    assert.equal(body(await cancel.handler({ identifier: 'example_test' }, confirms())).cancelled, true);
    await assert.rejects(readFile(file(root)));
  });
});

test('a damaged session file can still be cancelled', async () => {
  await withSession(async (root, cancel) => {
    await writeFile(file(root), '{ not valid');
    assert.equal(body(await cancel.handler({ identifier: 'example_test' }, confirms())).cancelled, true);
    await assert.rejects(readFile(file(root)));
  });
});

test('cancelling a missing session is an error', async () => {
  await withSession(async (_root, cancel) => {
    const result = await cancel.handler({ identifier: 'other_test' }, confirms());
    assert.equal(result.isError, true);
  });
});
