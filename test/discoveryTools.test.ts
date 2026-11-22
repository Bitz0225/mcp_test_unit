import { confirms, registeredTool } from './helpers.ts';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { McpServer } from '@modelcontextprotocol/server';
import { registerCreateSessionTool } from '../src/tools/createSession.ts';
import { registerFindRelatedTestsTool } from '../src/tools/findRelatedTests.ts';
import { registerConfigureSessionTool } from '../src/tools/configureSession.ts';
import { registerRunTestsTool } from '../src/tools/runTests.ts';

test('registered discovery tools complete a Generic baseline through their handlers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mcp-discovery-tools-'));
  try {
    await mkdir(join(root, 'lib'));
    await mkdir(join(root, 'test'));
    await writeFile(join(root, 'lib', 'item.js'), 'export const value = 1;');
    await writeFile(join(root, 'test', 'item.test.js'), "import '../lib/item.js';");
    const server = new McpServer({ name: 'discovery-tools-test', version: '1.0.0' });
    registerCreateSessionTool(server, root);
    registerFindRelatedTestsTool(server, root);
    registerConfigureSessionTool(server, root);
    registerRunTestsTool(server, root);
    const call = async (name: string, input: object) => {
      const response = await registeredTool(server, name).handler(input, confirms());
      assert.equal(response.isError, undefined, JSON.stringify(response));
      return JSON.parse(response.content[0].text);
    };
    const { identifier } = await call('create_session', { title: 'Item', requirements: 'Value', targetPath: 'lib/item.js' });
    assert.equal((await call('find_related_tests', { identifier })).configuration.status, 'needs-input');
    await call('configure_session', {
      identifier, language: 'JavaScript', framework: 'node:test', testDirectory: 'test',
      baseCommand: { executable: process.execPath, args: ['-e', 'process.exit(0)'] },
    });
    assert.equal((await call('find_related_tests', { identifier })).mode, 'alter');
    assert.equal((await call('run_tests', { identifier })).currentPhase, 'propose');
    const rejected = await registeredTool(server, 'run_tests').handler({ identifier });
    assert.equal(rejected.isError, true);
    assert.match(rejected.content[0].text, /only allowed in red, green, or refactor/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
