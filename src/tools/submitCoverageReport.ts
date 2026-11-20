import type { McpServer } from '@modelcontextprotocol/server';
import { coverageReportInputSchema, submitCoverageReport } from '../coverageReport.js';
import { loadSession } from '../sessionStore.js';

export function registerSubmitCoverageReportTool(server: McpServer, projectRoot: string): void {
  server.registerTool('submit_coverage_report', {
    description: 'Validate and save the AI coverage decisions for the current filtered standards.',
    inputSchema: coverageReportInputSchema,
  }, async (input) => {
    try {
      const result = await submitCoverageReport(projectRoot, input);
      return { ...(result && 'accepted' in result && result.accepted === false ? { isError: true } : {}), content: [{ type: 'text', text: JSON.stringify(result) }] };
    } catch (error) {
      const session = await loadSession(projectRoot, input.identifier).catch(() => undefined);
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
        currentPhase: session?.state.phase ?? 'unknown',
        nextStep: session?.summary.nextStep ?? 'Check the session identifier and retry.',
        ...((session?.state.configuration as { guarantees?: string } | undefined)?.guarantees === 'reduced' ? { note: 'Reduced guarantees: Generic test names are checked in saved file text; completeness cannot be proven.' } : {}),
      }) }] };
    }
  });
}
