import type { McpServer } from '@modelcontextprotocol/server';
import { cycleInputSchema, verifyRed } from '../cycle.js';
import { cycleError } from './cycleError.js';

export function registerVerifyRedTool(server: McpServer, root: string): void {
  server.registerTool('verify_red', { description: 'Run and verify the active test’s Red phase.', inputSchema: cycleInputSchema }, async (input) => {
    try { return { content: [{ type: 'text', text: JSON.stringify(await verifyRed(root, input)) }] }; }
    catch (error) { return { isError: true, content: [{ type: 'text', text: JSON.stringify(await cycleError(root, input.identifier, error)) }] }; }
  });
}
