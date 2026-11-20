import type { McpServer } from '@modelcontextprotocol/server';
import { configureInputSchema, configureSession } from '../discovery.js';
import { discoveryError } from './discoveryError.js';

export function registerConfigureSessionTool(server: McpServer, projectRoot: string): void {
  server.registerTool('configure_session', {
    description: 'Record configuration the server could not infer during discovery. A Generic base command is confirmed by the human through elicitation.',
    inputSchema: configureInputSchema,
  }, async (input, ctx) => {
    try {
      return { content: [{ type: 'text', text: JSON.stringify(await configureSession(projectRoot, input, ctx)) }] };
    } catch (error) {
      return { isError: true, content: [{ type: 'text', text: JSON.stringify(await discoveryError(projectRoot, input.identifier, error)) }] };
    }
  });
}
