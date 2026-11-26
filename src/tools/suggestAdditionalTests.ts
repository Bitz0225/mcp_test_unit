import type { McpServer } from '@modelcontextprotocol/server';
import { suggestAdditionalTests } from '../plan.js';
import type { HandlerContext } from '../humanDecision.js';
import { identifierSchema, NAMES_NOTE } from '../sessionStore.js';
import { handle } from './respond.js';

export function registerSuggestAdditionalTestsTool(server: McpServer, projectRoot: string): void {
  server.registerTool('suggest_additional_tests', {
    description: 'Ask the human whether to stop with the current coverage or keep looking for more tests (by elicitation; clients without elicitation are refused), then compile the accepted coverage report into a draft plan.',
    inputSchema: identifierSchema,
  }, async (input, ctx: HandlerContext) => handle(projectRoot, input.identifier, () => suggestAdditionalTests(projectRoot, input, ctx), NAMES_NOTE));
}
