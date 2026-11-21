import type { McpServer } from '@modelcontextprotocol/server';
import { coverageReportInputSchema, submitCoverageReport } from '../coverageReport.js';
import { NAMES_NOTE } from '../sessionStore.js';
import { reply, replyError } from './respond.js';

export function registerSubmitCoverageReportTool(server: McpServer, projectRoot: string): void {
  server.registerTool('submit_coverage_report', {
    description: 'Validate and save the AI coverage decisions for the current filtered standards.',
    inputSchema: coverageReportInputSchema,
  }, async (input) => {
    try {
      const result = await submitCoverageReport(projectRoot, input);
      return reply(result, 'accepted' in result && result.accepted === false);
    } catch (error) {
      return replyError(projectRoot, input.identifier, error, NAMES_NOTE);
    }
  });
}
