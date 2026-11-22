import type { McpServer } from '@modelcontextprotocol/server';
import { runBaseline } from '../discovery.js';
import { runSessionTests, runTestsInputSchema } from '../cycle/run.js';
import { loadSession } from '../sessionStore.js';
import { handle } from './respond.js';

export function registerRunTestsTool(server: McpServer, projectRoot: string): void {
  server.registerTool('run_tests', {
    description: 'Run the fixed base test command for the baseline or as cycle feedback.',
    inputSchema: runTestsInputSchema,
  }, async ({ identifier, scope }) => handle(projectRoot, identifier, async () => {
    const session = await loadSession(projectRoot, identifier);
    if (session.state.phase !== 'discover') return runSessionTests(projectRoot, { identifier, scope });
    if (scope === 'target') throw new Error('Discovery baseline must run the whole suite. Use scope suite.');
    return runBaseline(projectRoot, identifier);
  }));
}
