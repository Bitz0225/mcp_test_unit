import type { McpServer } from '@modelcontextprotocol/server';
import { writeTestFile, writeTestInputSchema } from '../cycle.js';
import { cycleError } from './cycleError.js';

export function registerWriteTestFileTool(server: McpServer, root: string): void {
  server.registerTool('write_test_file', { description: 'Replace the active behavior’s bound test file with complete content.', inputSchema: writeTestInputSchema }, async (input) => {
    try { return { content: [{ type: 'text', text: JSON.stringify(await writeTestFile(root, input)) }] }; }
    catch (error) { return { isError: true, content: [{ type: 'text', text: JSON.stringify(await cycleError(root, input.identifier, error)) }] }; }
  });
}
