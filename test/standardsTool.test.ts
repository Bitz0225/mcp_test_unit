import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { McpServer } from '@modelcontextprotocol/server';
import { createSession, loadSession, saveSession } from '../src/sessionStore.ts';
import { registerGetApplicableStandardsTool } from '../src/tools/getApplicableStandards.ts';
import { registeredTool } from './helpers.ts';

test('registered tool stores tags, returns vocabulary and checklist, and enforces propose phase', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mcp-standards-'));
  try {
    const { identifier } = await createSession(root, { title: 'Case', requirements: 'Test a case.', targetPath: 'lib/case.dart' });
    const server = new McpServer({ name: 'standards-test', version: '1.0.0' });
    registerGetApplicableStandardsTool(server, root);
    const handler = registeredTool(server, 'get_applicable_standards').handler;
    const premature = await handler({ identifier, tags: ['number'] });
    assert.equal(premature.isError, true);
    assert.match(premature.content[0].text, /only allowed in propose/);

    const session = await loadSession(root, identifier);
    session.state.phase = 'propose';
    session.state.configuration = { status: 'resolved', guarantees: 'reduced' };
    await saveSession(root, identifier, session);

    const invalid = await handler({ identifier, tags: ['unknown'] });
    assert.equal(invalid.isError, true);
    assert.match(invalid.content[0].text, /Valid tags:/);
    assert.equal((await loadSession(root, identifier)).state.standardsRequested, false);

    const response = await handler({ identifier, tags: ['number', 'number'], entries: [{ id: 'injected' }] });
    assert.equal(response.isError, undefined);
    const output = JSON.parse(response.content[0].text);
    assert.equal(output.currentPhase, 'propose');
    assert.match(output.nextStep, /submit_coverage_report/);
    assert.match(output.note, /Reduced guarantees/);
    assert.equal(output.tagVocabulary.length, 21);
    assert.deepEqual(output.tags, ['number']);
    assert.equal(output.standards.some((entry: Record<string, unknown>) => entry.id === 'injected' || 'ideas' in entry), false);
    assert.deepEqual((await loadSession(root, identifier)).state.tags, ['number']);
    assert.equal((await loadSession(root, identifier)).state.standardsRequested, true);

    const complete = JSON.parse((await handler({ identifier, tags: output.tagVocabulary.map((tag: { id: string }) => tag.id) })).content[0].text);
    assert.equal(complete.standards.length, 51);
    assert.equal('totalCount' in complete || 'fullCatalog' in complete, false);
    assert.equal((await loadSession(root, identifier)).state.tags.length, 21);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
