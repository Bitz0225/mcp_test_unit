import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { identifierSchema, loadSession, phaseError } from '../sessionStore.js';
import { suggestTestData } from '../testData.js';
import { handle } from './respond.js';

const inputSchema = identifierSchema.extend({ symbol: z.string().min(1).optional() });

export function registerSuggestTestDataTool(server: McpServer, projectRoot: string): void {
  server.registerTool('suggest_test_data', {
    description: 'Read-only boundary values for the target\'s parameters, I/O import advice, and the project\'s mocking style. Dart/Flutter sessions in propose or red. Returns ideas only: no mocks, no test code. Distinct from suggest_additional_tests, which compiles the plan.',
    inputSchema,
  }, async ({ identifier, symbol }) => handle(projectRoot, identifier, async () => {
    const session = await loadSession(projectRoot, identifier);
    if (session.state.phase !== 'propose' && session.state.phase !== 'red') throw phaseError(session, 'suggest_test_data', 'propose or red');
    if (session.state.configuration.guarantees !== 'full') throw new Error('suggest_test_data needs the Full adapter (Dart or Flutter); it reads Dart signatures and does not run in Generic sessions.');
    return { currentPhase: session.summary.phase, nextStep: session.summary.nextStep, ...(await suggestTestData(projectRoot, session, symbol)) };
  }));
}
