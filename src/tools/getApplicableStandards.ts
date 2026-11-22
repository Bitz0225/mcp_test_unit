import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { identifierSchema, loadSession, phaseError, reducedNote, saveSession, EXIT_CODE_NOTE } from '../sessionStore.js';
import { selectStandards, tagVocabulary } from '../standardsCatalog.js';
import { handle } from './respond.js';

const inputSchema = identifierSchema.extend({ tags: z.array(z.string()) });

export function registerGetApplicableStandardsTool(server: McpServer, projectRoot: string): void {
  server.registerTool('get_applicable_standards', {
    description: 'Record applicability tags and return the matching read-only standards checklist and tag vocabulary.',
    inputSchema,
  }, async ({ identifier, tags }) => handle(projectRoot, identifier, async () => {
    const session = await loadSession(projectRoot, identifier);
    if (session.state.phase !== 'propose') throw phaseError(session, 'get_applicable_standards', 'propose');
    const filtered = selectStandards(tags);
    if (JSON.stringify(session.state.tags) !== JSON.stringify(filtered.tags)) session.state.coverageReport = null;
    session.state.tags = filtered.tags;
    session.state.standardsRequested = true;
    await saveSession(projectRoot, identifier, session);
    return {
      currentPhase: session.summary.phase,
      nextStep: session.summary.nextStep,
      tagVocabulary: tagVocabulary(),
      tags: filtered.tags,
      standards: filtered.standards,
      ...reducedNote(session, EXIT_CODE_NOTE),
    };
  }, EXIT_CODE_NOTE));
}
