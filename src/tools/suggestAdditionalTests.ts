import type { McpServer } from '@modelcontextprotocol/server';
import { planIdentifierSchema, suggestAdditionalTests } from '../plan.js';
import { loadSession } from '../sessionStore.js';

export function registerSuggestAdditionalTestsTool(server: McpServer, projectRoot: string): void {
  server.registerTool('suggest_additional_tests', {
    description: 'Compile the accepted coverage report into a draft plan for human review.',
    inputSchema: planIdentifierSchema,
  }, async (input) => {
    try {
      return { content: [{ type: 'text', text: JSON.stringify(await suggestAdditionalTests(projectRoot, input)) }] };
    } catch (error) {
      const session = await loadSession(projectRoot, input.identifier).catch(() => undefined);
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
        currentPhase: session?.state.phase ?? 'unknown',
        nextStep: session?.summary.nextStep ?? 'Check the session identifier and retry.',
      }) }] };
    }
  });
}
