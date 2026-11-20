import type { McpServer } from '@modelcontextprotocol/server';
import { findRelatedTests, identifierSchema } from '../discovery.js';
import { discoveryError } from './discoveryError.js';

export function registerFindRelatedTestsTool(server: McpServer, projectRoot: string): void {
  server.registerTool('find_related_tests', {
    description: 'Discover unit tests, infer configuration, and snapshot related files.',
    inputSchema: identifierSchema,
  }, async ({ identifier }) => {
    try {
      return { content: [{ type: 'text', text: JSON.stringify(await findRelatedTests(projectRoot, identifier)) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: JSON.stringify(await discoveryError(projectRoot, identifier, error)) }] };
    }
  });
}
