import type { McpServer } from '@modelcontextprotocol/server';
import { askPlanDecision, decidePlan } from '../plan.js';
import { decideAmendment } from '../amendPlan.js';
import { identifierSchema, NAMES_NOTE } from '../sessionStore.js';
import type { HandlerContext } from '../humanDecision.js';
import { reply, replyError } from './respond.js';

export function registerApprovePlanTool(server: McpServer, projectRoot: string): void {
  server.registerTool('approve_plan', {
    description: 'Ask the human to approve or reject the plan through elicitation and record the decision. The AI cannot supply the decision; clients without elicitation are refused.',
    inputSchema: identifierSchema,
  }, async (input, ctx: HandlerContext) => {
    try {
      const { identifier, session, human } = await askPlanDecision(projectRoot, input, ctx);
      const decide = session.state.amendment ? decideAmendment : decidePlan;
      const body = await decide(projectRoot, identifier, session, human);
      return reply(body, 'error' in body);
    } catch (error) {
      return replyError(projectRoot, input.identifier, error, NAMES_NOTE);
    }
  });
}
