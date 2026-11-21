import type { McpServer } from '@modelcontextprotocol/server';
import { verifyRefactor } from '../cycle/refactor.js';
import { CYCLE_NOTE, identifierSchema } from '../sessionStore.js';
import { handle } from './respond.js';

export function registerVerifyRefactorTool(server: McpServer, root: string): void {
  server.registerTool('verify_refactor', {
    description: 'Run whole-suite Refactor checks and finish the active behavior.',
    inputSchema: identifierSchema,
  }, async (input) => handle(root, input.identifier, () => verifyRefactor(root, input), CYCLE_NOTE));
}
