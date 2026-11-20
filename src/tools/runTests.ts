import type { McpServer } from '@modelcontextprotocol/server';
import { runBaseline } from '../discovery.js';
import { runSessionTests, runTestsInputSchema } from '../cycle.js';
import { loadSession } from '../sessionStore.js';
import { discoveryError } from './discoveryError.js';

export function registerRunTestsTool(server: McpServer, projectRoot: string): void {
  server.registerTool('run_tests', {
    description: 'Run the fixed base test command for the baseline or as cycle feedback.',
    inputSchema: runTestsInputSchema,
  }, async ({ identifier, scope }) => {
    try {
      const session = await loadSession(projectRoot, identifier);
      if (session.state.phase === 'discover' && scope === 'target') throw new Error('Discovery baseline must run the whole suite. Use scope suite.');
      const output = session.state.phase === 'discover' ? await runBaseline(projectRoot, identifier) : await runSessionTests(projectRoot, { identifier, scope });
      return { content: [{ type: 'text', text: JSON.stringify(output) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: JSON.stringify(await discoveryError(projectRoot, identifier, error)) }] };
    }
  });
}
