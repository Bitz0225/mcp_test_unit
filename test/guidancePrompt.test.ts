import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { McpServer } from '@modelcontextprotocol/server';
import { registerGuidancePrompt, WORKFLOW_GUIDANCE } from '../src/guidancePrompt.ts';

const workflowOrder = [
  'create_session', 'find_related_tests', 'configure_session', 'run_tests', 'get_applicable_standards',
  'submit_coverage_report', 'suggest_additional_tests', 'approve_plan', 'start_cycle', 'write_test_file',
  'verify_red', 'verify_green', 'verify_refactor',
];

test('guidance names every workflow tool, first mentions follow the workflow order', () => {
  const firstMentions = workflowOrder.map((tool) => WORKFLOW_GUIDANCE.indexOf(tool));
  assert.ok(firstMentions.every((index) => index >= 0), 'every workflow tool is named');
  assert.deepEqual([...firstMentions].sort((a, b) => a - b), firstMentions);
  for (const tool of ['amend_plan', 'get_status']) assert.ok(WORKFLOW_GUIDANCE.includes(tool));
});

test('guidance contains no standards-catalog content', async () => {
  const catalog = JSON.parse(await readFile(new URL('../standards-catalog.json', import.meta.url), 'utf8'));
  for (const entry of catalog.entries as { id: string; description: string; ideas: string[] }[]) {
    for (const text of [entry.id, entry.description, ...entry.ideas]) assert.equal(WORKFLOW_GUIDANCE.includes(text), false, text);
  }
});

test('the prompt is registered without arguments and returns the guidance as one user message', async () => {
  const server = new McpServer({ name: 'prompt-test', version: '1.0.0' });
  registerGuidancePrompt(server);
  // _registeredPrompts is SDK-private; tests reach it on purpose, as registeredTool does for tools.
  const prompts = (server as unknown as { _registeredPrompts: Record<string, { handler: (args: object, ctx: object) => Promise<unknown> | unknown }> })._registeredPrompts;
  const result = await prompts['unit_test_workflow']!.handler({}, {}) as { messages: { role: string; content: { type: string; text: string } }[] };
  assert.equal(result.messages.length, 1);
  assert.equal(result.messages[0]!.role, 'user');
  assert.equal(result.messages[0]!.content.text, WORKFLOW_GUIDANCE);
});

test('guidance covers stubs before start_cycle, no building ahead in Green, and guard tests', () => {
  assert.match(WORKFLOW_GUIDANCE, /Before start_cycle: .*stub that throws/);
  assert.match(WORKFLOW_GUIDANCE, /implement only what the active behavior needs/);
  assert.match(WORKFLOW_GUIDANCE, /guard \(guard: \{ reason \}\)/);
  assert.match(WORKFLOW_GUIDANCE, /A guard test is the exception: it must pass/);
});

test('guidance places suggest_test_data in propose and before writing a test in red', () => {
  assert.match(WORKFLOW_GUIDANCE, /suggest_test_data \(propose, or in red before you write a test\)/);
  assert.ok(WORKFLOW_GUIDANCE.indexOf('suggest_test_data') > WORKFLOW_GUIDANCE.indexOf('get_applicable_standards'));
  assert.ok(WORKFLOW_GUIDANCE.indexOf('suggest_test_data') < WORKFLOW_GUIDANCE.indexOf('submit_coverage_report'));
});
