import type { McpServer } from '@modelcontextprotocol/server';
import { cycleInputSchema, verifyGreen } from '../cycle.js';
import { cycleError } from './cycleError.js';

export function registerVerifyGreenTool(server: McpServer, root: string): void {
  server.registerTool('verify_green', { description: 'Run target and suite checks for Green and report impacted tests.', inputSchema: cycleInputSchema }, async (input) => {
    try { return { content: [{ type: 'text', text: JSON.stringify(await verifyGreen(root, input)) }] }; }
    catch (error) { return { isError: true, content: [{ type: 'text', text: JSON.stringify(await cycleError(root, input.identifier, error)) }] }; }
  });
}
