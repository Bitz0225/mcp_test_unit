import type { McpServer } from '@modelcontextprotocol/server';
import { amendPlan, amendPlanInputSchema } from '../amendPlan.js';
import { cycleError } from './cycleError.js';

export function registerAmendPlanTool(server: McpServer, root: string): void {
  server.registerTool('amend_plan', {
    description: 'Submit appended behaviors; the human confirms the proposal by elicitation, then decides separately through approve_plan.',
    inputSchema: amendPlanInputSchema,
  }, async (input, ctx) => {
    try { return { content: [{ type: 'text', text: JSON.stringify(await amendPlan(root, input, ctx)) }] }; }
    catch (error) { return { isError: true, content: [{ type: 'text', text: JSON.stringify(await cycleError(root, input.identifier, error)) }] }; }
  });
}
