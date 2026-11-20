import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { loadSession } from '../sessionStore.js';

const inputSchema = z.object({ identifier: z.string().min(1) });

export function registerGetStatusTool(server: McpServer, projectRoot: string): void {
  server.registerTool(
    'get_status',
    {
      description: 'Read a session summary by its identifier.',
      inputSchema,
    },
    async ({ identifier }) => {
      try {
        const session = await loadSession(projectRoot, identifier);
        return {
          content: [{ type: 'text', text: JSON.stringify({
            identifier,
            currentPhase: session.summary.phase,
            configurationStatus: session.summary.configurationStatus,
            behaviorStatuses: session.summary.behaviorStatuses,
            behaviors: session.state.behaviors.map((behavior) => ({ id: behavior.id, status: behavior.status })),
            activeBehaviorId: session.state.activeBehaviorId ?? null,
            nextStep: session.summary.nextStep,
            ...((session.state.configuration as { guarantees?: string }).guarantees === 'reduced' ? { note: 'Reduced guarantees: Generic mode uses exit-code results and cannot run a single test.' } : {}),
          }) }],
        };
      } catch (error) {
        const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify({
            error: missing ? `No session "${identifier}" exists: it finished (the file is deleted when a session reaches done) or was never created.` : error instanceof Error ? error.message : String(error),
            currentPhase: 'unknown',
            nextStep: missing ? 'If the work finished, rely on the final summary returned at done. Otherwise call create_session for the target.' : 'Check the session identifier and inspect the named session file if it is damaged.',
          }) }],
        };
      }
    },
  );
}
