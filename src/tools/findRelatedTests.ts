import type { McpServer } from '@modelcontextprotocol/server';
import { findRelatedTests } from '../discovery.js';
import { identifierSchema } from '../sessionStore.js';
import { handle } from './respond.js';

export function registerFindRelatedTestsTool(server: McpServer, projectRoot: string): void {
  server.registerTool('find_related_tests', {
    description: 'Discover unit tests, infer configuration, and snapshot related files.',
    inputSchema: identifierSchema,
  }, async ({ identifier }) => handle(projectRoot, identifier, () => findRelatedTests(projectRoot, identifier)));
}
