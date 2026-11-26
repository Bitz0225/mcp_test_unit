import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { McpServer } from '@modelcontextprotocol/server';
import { createSession, loadSession, saveSession } from '../src/sessionStore.ts';
import { registerSuggestTestDataTool } from '../src/tools/suggestTestData.ts';
import { registeredTool } from './helpers.ts';

const source = 'int qty(int a) => a;\nclass Cart { void add(int n) {} }\nclass Order { void add(int n) {} }\n';

async function withTool(action: (root: string, identifier: string, call: (input: object) => Promise<{ isError?: boolean; body: Record<string, unknown> }>) => Promise<void>, text = source) {
  const root = await mkdtemp(join(tmpdir(), 'mcp-suggest-'));
  try {
    await mkdir(join(root, 'lib'), { recursive: true });
    await writeFile(join(root, 'lib', 'checkout.dart'), text);
    const { identifier } = await createSession(root, { title: 'Checkout', requirements: 'Prices.', targetPath: 'lib/checkout.dart' });
    const server = new McpServer({ name: 'suggest-test', version: '1.0.0' });
    registerSuggestTestDataTool(server, root);
    const tool = registeredTool(server, 'suggest_test_data');
    const call = async (input: object) => {
      const result = await tool.handler(input);
      return { isError: result.isError, body: JSON.parse(result.content[0]!.text) as Record<string, unknown> };
    };
    await action(root, identifier, call);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function setState(root: string, identifier: string, phase: 'discover' | 'propose' | 'ready' | 'red', guarantees: 'full' | 'reduced' = 'full') {
  const session = await loadSession(root, identifier);
  session.state.phase = phase;
  session.state.configuration = { status: 'resolved', guarantees, language: 'dart', framework: 'flutter', testDirectory: 'test' };
  await saveSession(root, identifier, session);
}

const sessionFile = (root: string, identifier: string) => join(root, 'test_sessions', `${identifier}.json`);

test('accepted in propose and red; rejected in ready with the phase and next step; session file unchanged', async () => {
  await withTool(async (root, identifier, call) => {
    await setState(root, identifier, 'ready');
    const rejected = await call({ identifier });
    assert.equal(rejected.isError, true);
    assert.match(String(rejected.body.error), /only allowed in propose or red/);
    for (const phase of ['propose', 'red'] as const) {
      await setState(root, identifier, phase);
      const before = await readFile(sessionFile(root, identifier));
      const ok = await call({ identifier });
      assert.equal(ok.isError, undefined);
      assert.equal(ok.body.currentPhase, phase);
      assert.ok(ok.body.nextStep);
      assert.ok(Array.isArray(ok.body.parameters));
      assert.deepEqual(await readFile(sessionFile(root, identifier)), before);
    }
  });
});

test('Generic sessions are refused', async () => {
  await withTool(async (root, identifier, call) => {
    await setState(root, identifier, 'propose', 'reduced');
    const refused = await call({ identifier });
    assert.equal(refused.isError, true);
    assert.match(String(refused.body.error), /Full adapter/);
  });
});

test('an oversized file and an ambiguous symbol are refused with a reason', async () => {
  await withTool(async (root, identifier, call) => {
    await setState(root, identifier, 'propose');
    const ambiguous = await call({ identifier, symbol: 'add' });
    assert.equal(ambiguous.isError, true);
    assert.match(String(ambiguous.body.error), /ambiguous.*Cart\.add, Order\.add/);
  });
  await withTool(async (root, identifier, call) => {
    await setState(root, identifier, 'propose');
    const big = await call({ identifier });
    assert.equal(big.isError, true);
    assert.match(String(big.body.error), /larger than 1048576 bytes/);
  }, 'void a() {}\n' + '// x\n'.repeat(250000));
});

test('a target that is not a .dart file is refused', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mcp-suggest-'));
  try {
    await mkdir(join(root, 'lib'), { recursive: true });
    await writeFile(join(root, 'lib', 'notes.txt'), 'hello');
    const { identifier } = await createSession(root, { title: 'Notes', requirements: 'Notes.', targetPath: 'lib/notes.txt' });
    await setState(root, identifier, 'propose');
    const server = new McpServer({ name: 'suggest-test', version: '1.0.0' });
    registerSuggestTestDataTool(server, root);
    const result = await registeredTool(server, 'suggest_test_data').handler({ identifier });
    assert.equal(result.isError, true);
    assert.match(result.content[0]!.text, /not a \.dart file/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a symlink that leaves the project root is refused', async () => {
  await withTool(async (root, identifier, call) => {
    await setState(root, identifier, 'propose');
    const outside = await mkdtemp(join(tmpdir(), 'mcp-outside-'));
    try {
      await writeFile(join(outside, 'secret.dart'), 'void secret(int a) {}\n');
      await rm(join(root, 'lib', 'checkout.dart'));
      try { await symlink(join(outside, 'secret.dart'), join(root, 'lib', 'checkout.dart')); } catch { return; } // no symlink right on this machine
      const refused = await call({ identifier });
      assert.equal(refused.isError, true);
      assert.match(String(refused.body.error), /outside the project root/);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
