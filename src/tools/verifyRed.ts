import type { McpServer } from '@modelcontextprotocol/server';
import { verifyRed } from '../cycle/red.js';
import { CYCLE_NOTE, identifierSchema } from '../sessionStore.js';
import { handle } from './respond.js';

export function registerVerifyRedTool(server: McpServer, root: string): void {
  server.registerTool('verify_red', {
    description: 'Run and verify the active test’s Red phase.',
    inputSchema: identifierSchema,
  }, async (input) => handle(root, input.identifier, () => verifyRed(root, input), CYCLE_NOTE));
}
