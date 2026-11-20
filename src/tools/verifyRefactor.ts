import type { McpServer } from '@modelcontextprotocol/server';
import { cycleInputSchema, verifyRefactor } from '../cycle.js';
import { cycleError } from './cycleError.js';

export function registerVerifyRefactorTool(server: McpServer, root: string): void {
  server.registerTool('verify_refactor', { description: 'Run whole-suite Refactor checks and finish the active behavior.', inputSchema: cycleInputSchema }, async (input) => {
    try { return { content: [{ type: 'text', text: JSON.stringify(await verifyRefactor(root, input)) }] }; }
    catch (error) { return { isError: true, content: [{ type: 'text', text: JSON.stringify(await cycleError(root, input.identifier, error)) }] }; }
  });
}
