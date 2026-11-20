import type { McpServer } from '@modelcontextprotocol/server';
import { createSession, createSessionInputSchema } from '../sessionStore.js';

export function registerCreateSessionTool(server: McpServer, projectRoot: string): void {
  server.registerTool(
    'create_session',
    {
      description: 'Create and persist a unit-test session for one target in the configured project.',
      inputSchema: createSessionInputSchema,
    },
    async (input) => {
      try {
        const result = await createSession(projectRoot, input);
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              identifier: result.identifier,
              currentPhase: result.session.summary.phase,
              nextStep: result.session.summary.nextStep,
            }),
          }],
        };
      } catch (error) {
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({
            error: error instanceof Error ? error.message : String(error),
            currentPhase: 'discover',
            nextStep: 'Correct the request, or inspect and continue the existing session if this target already has one.',
          }) }],
        };
      }
    },
  );
}
