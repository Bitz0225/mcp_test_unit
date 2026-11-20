import type { McpServer } from '@modelcontextprotocol/server';
import { startCycle, startCycleInputSchema } from '../cycle.js';
import { cycleError } from './cycleError.js';

export function registerStartCycleTool(server: McpServer, root: string): void {
  server.registerTool('start_cycle', { description: 'Start one approved pending behavior and guard its target source.', inputSchema: startCycleInputSchema }, async (input) => {
    try { return { content: [{ type: 'text', text: JSON.stringify(await startCycle(root, input)) }] }; }
    catch (error) { return { isError: true, content: [{ type: 'text', text: JSON.stringify(await cycleError(root, input.identifier, error)) }] }; }
  });
}
