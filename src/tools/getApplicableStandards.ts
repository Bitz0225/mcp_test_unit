import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { loadSession, saveSession } from '../sessionStore.js';
import { selectStandards, tagVocabulary } from '../standardsCatalog.js';

const inputSchema = z.object({
  identifier: z.string().regex(/^[a-z0-9_]+$/),
  tags: z.array(z.string()),
});

export function registerGetApplicableStandardsTool(server: McpServer, projectRoot: string): void {
  server.registerTool('get_applicable_standards', {
    description: 'Record applicability tags and return the matching read-only standards checklist and tag vocabulary.',
    inputSchema,
  }, async ({ identifier, tags }) => {
    try {
      const session = await loadSession(projectRoot, identifier);
      if (session.state.phase !== 'propose') {
        throw new Error(`Session is in ${session.state.phase}. get_applicable_standards is only allowed in propose. Next: ${session.summary.nextStep}`);
      }
      const filtered = selectStandards(tags);
      if (JSON.stringify(session.state.tags) !== JSON.stringify(filtered.tags)) session.state.coverageReport = null;
      session.state.tags = filtered.tags;
      session.state.standardsRequested = true;
      await saveSession(projectRoot, identifier, session);
      return { content: [{ type: 'text', text: JSON.stringify({
        currentPhase: session.summary.phase,
        nextStep: session.summary.nextStep,
        tagVocabulary: tagVocabulary(),
        tags: filtered.tags,
        standards: filtered.standards,
        ...((session.state.configuration as { guarantees?: string }).guarantees === 'reduced'
          ? { note: 'Reduced guarantees: Generic mode uses exit-code results and cannot run a single test.' } : {}),
      }) }] };
    } catch (error) {
      const session = await loadSession(projectRoot, identifier).catch(() => undefined);
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
        currentPhase: session?.state.phase ?? 'unknown',
        nextStep: session?.summary.nextStep ?? 'Check the session identifier and retry.',
        ...((session?.state.configuration as { guarantees?: string } | undefined)?.guarantees === 'reduced'
          ? { note: 'Reduced guarantees: Generic mode uses exit-code results and cannot run a single test.' } : {}),
      }) }] };
    }
  });
}
