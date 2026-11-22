import type { McpServer } from '@modelcontextprotocol/server';
import { startCycle, startCycleInputSchema } from '../cycle/start.js';
import { CYCLE_NOTE } from '../sessionStore.js';
import { handle } from './respond.js';

export function registerStartCycleTool(server: McpServer, root: string): void {
  server.registerTool('start_cycle', {
    description: 'Start one approved pending behavior and guard its target source.',
    inputSchema: startCycleInputSchema,
  }, async (input) => handle(root, input.identifier, () => startCycle(root, input), CYCLE_NOTE));
}
