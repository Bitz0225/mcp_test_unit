import type { McpServer } from '@modelcontextprotocol/server';
import { configureInputSchema, configureSession } from '../discovery.js';
import { handle } from './respond.js';

export function registerConfigureSessionTool(server: McpServer, projectRoot: string): void {
  server.registerTool('configure_session', {
    description: 'Record configuration the server could not infer during discovery. A Generic base command is confirmed by the human through elicitation.',
    inputSchema: configureInputSchema,
  }, async (input, ctx) => handle(projectRoot, input.identifier, () => configureSession(projectRoot, input, ctx)));
}
