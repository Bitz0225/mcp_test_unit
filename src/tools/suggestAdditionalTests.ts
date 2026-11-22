import type { McpServer } from '@modelcontextprotocol/server';
import { suggestAdditionalTests } from '../plan.js';
import { identifierSchema, NAMES_NOTE } from '../sessionStore.js';
import { handle } from './respond.js';

export function registerSuggestAdditionalTestsTool(server: McpServer, projectRoot: string): void {
  server.registerTool('suggest_additional_tests', {
    description: 'Compile the accepted coverage report into a draft plan for human review.',
    inputSchema: identifierSchema,
  }, async (input) => handle(projectRoot, input.identifier, () => suggestAdditionalTests(projectRoot, input), NAMES_NOTE));
}
