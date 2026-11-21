import type { McpServer } from '@modelcontextprotocol/server';
import { amendPlan, amendPlanInputSchema } from '../amendPlan.js';
import { CYCLE_NOTE } from '../sessionStore.js';
import { handle } from './respond.js';

export function registerAmendPlanTool(server: McpServer, root: string): void {
  server.registerTool('amend_plan', {
    description: 'Submit appended behaviors; the human confirms the proposal by elicitation, then decides separately through approve_plan.',
    inputSchema: amendPlanInputSchema,
  }, async (input, ctx) => handle(root, input.identifier, () => amendPlan(root, input, ctx), CYCLE_NOTE));
}
