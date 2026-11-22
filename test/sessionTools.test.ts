import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { McpServer } from '@modelcontextprotocol/server';
import { registerCreateSessionTool } from '../src/tools/createSession.ts';
import { registerGetStatusTool } from '../src/tools/getStatus.ts';
import { registeredTool } from './helpers.ts';

async function withProject(action: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'mcp-session-tools-'));
  try {
    await action(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function captureTool(register: (server: McpServer, root: string) => void, root: string, name: string) {
  const server = new McpServer({ name: 'session-test', version: '1.0.0' });
  register(server, root);
  return registeredTool(server, name);
}

test('registers create_session and get_status with working handlers', async () => {
  await withProject(async (root: string) => {
    const createTool = captureTool(registerCreateSessionTool, root, 'create_session');
    assert.ok(createTool);
    const created = await createTool.handler({
      title: 'Example feature',
      requirements: 'It handles the expected input.',
      targetPath: 'lib/example.dart',
    });
    const createdResult = JSON.parse(created.content[0].text);
    assert.equal(createdResult.identifier, 'example_test');
    assert.equal(createdResult.currentPhase, 'discover');
    assert.match(createdResult.nextStep, /Call find_related_tests/);

    const statusTool = captureTool(registerGetStatusTool, root, 'get_status');
    assert.ok(statusTool);
    const status = await statusTool.handler({ identifier: createdResult.identifier });
    assert.deepEqual(JSON.parse(status.content[0].text), {
      identifier: 'example_test',
      currentPhase: 'discover',
      configurationStatus: 'needs-input',
      behaviorStatuses: [],
      behaviors: [],
      activeBehaviorId: null,
      nextStep: createdResult.nextStep,
    });
  });
});
