import type { McpServer } from '@modelcontextprotocol/server';
import { writeTestFile, writeTestInputSchema } from '../cycle/write.js';
import { CYCLE_NOTE } from '../sessionStore.js';
import { handle } from './respond.js';

export function registerWriteTestFileTool(server: McpServer, root: string): void {
  server.registerTool('write_test_file', {
    description: 'Replace the active behavior’s bound test file with complete content.',
    inputSchema: writeTestInputSchema,
  }, async (input) => handle(root, input.identifier, () => writeTestFile(root, input), CYCLE_NOTE));
}
