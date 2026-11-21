import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import * as z from 'zod/v4';
import { registerCreateSessionTool } from './tools/createSession.js';
import { registerGetStatusTool } from './tools/getStatus.js';
import { registerFindRelatedTestsTool } from './tools/findRelatedTests.js';
import { registerConfigureSessionTool } from './tools/configureSession.js';
import { registerRunTestsTool } from './tools/runTests.js';
import { registerGetApplicableStandardsTool } from './tools/getApplicableStandards.js';
import { registerSubmitCoverageReportTool } from './tools/submitCoverageReport.js';
import { registerSuggestAdditionalTestsTool } from './tools/suggestAdditionalTests.js';
import { registerApprovePlanTool } from './tools/approvePlan.js';
import { registerAmendPlanTool } from './tools/amendPlan.js';
import { registerStartCycleTool } from './tools/startCycle.js';
import { registerWriteTestFileTool } from './tools/writeTestFile.js';
import { registerVerifyRedTool } from './tools/verifyRed.js';
import { registerVerifyGreenTool } from './tools/verifyGreen.js';
import { registerVerifyRefactorTool } from './tools/verifyRefactor.js';
import { registerGuidancePrompt } from './guidancePrompt.js';

void serveStdio(() => {
  const server = new McpServer({ name: 'mcp-unit-test', version: '1.0.0' });

  server.registerTool(
    'ping',
    {
      description: 'Check that the MCP server is reachable.',
      inputSchema: z.object({}),
    },
    async () => ({ content: [{ type: 'text', text: 'pong' }] }),
  );

  const projectRoot = process.cwd();
  registerCreateSessionTool(server, projectRoot);
  registerGetStatusTool(server, projectRoot);
  registerFindRelatedTestsTool(server, projectRoot);
  registerConfigureSessionTool(server, projectRoot);
  registerRunTestsTool(server, projectRoot);
  registerGetApplicableStandardsTool(server, projectRoot);
  registerSubmitCoverageReportTool(server, projectRoot);
  registerSuggestAdditionalTestsTool(server, projectRoot);
  registerApprovePlanTool(server, projectRoot);
  registerAmendPlanTool(server, projectRoot);
  registerStartCycleTool(server, projectRoot);
  registerWriteTestFileTool(server, projectRoot);
  registerVerifyRedTool(server, projectRoot);
  registerVerifyGreenTool(server, projectRoot);
  registerVerifyRefactorTool(server, projectRoot);
  registerGuidancePrompt(server);

  return server;
});
