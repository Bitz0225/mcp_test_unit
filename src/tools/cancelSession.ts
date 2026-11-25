import type { McpServer } from '@modelcontextprotocol/server';
import { cancelSession } from '../cancelSession.js';
import type { HandlerContext } from '../humanDecision.js';
import { identifierSchema } from '../sessionStore.js';
import { handle } from './respond.js';

export function registerCancelSessionTool(server: McpServer, projectRoot: string): void {
  server.registerTool('cancel_session', {
    description: 'Ask the human to confirm, then delete this session\'s own file so the target can start over. Works in any phase. Never touches test or source files. Clients without elicitation are refused.',
    inputSchema: identifierSchema,
  }, async (input, ctx: HandlerContext) => handle(projectRoot, input.identifier, () => cancelSession(projectRoot, input.identifier, ctx)));
}
