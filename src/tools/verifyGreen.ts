import type { McpServer } from '@modelcontextprotocol/server';
import { verifyGreen } from '../cycle/green.js';
import { CYCLE_NOTE, identifierSchema } from '../sessionStore.js';
import { handle } from './respond.js';

export function registerVerifyGreenTool(server: McpServer, root: string): void {
  server.registerTool('verify_green', {
    description: 'Run target and suite checks for Green and report impacted tests.',
    inputSchema: identifierSchema,
  }, async (input) => handle(root, input.identifier, () => verifyGreen(root, input), CYCLE_NOTE));
}
