import * as z from 'zod/v4';
import { identifierSchema, loadSession, phaseError } from '../sessionStore.js';
import { result, runSuite, runTarget } from './shared.js';

export const runTestsInputSchema = identifierSchema.extend({ scope: z.enum(['suite', 'target']).optional() });

export async function runSessionTests(root: string, raw: unknown) {
  const { identifier, scope = 'suite' } = runTestsInputSchema.parse(raw);
  const session = await loadSession(root, identifier);
  if (!['red', 'green', 'refactor'].includes(session.state.phase)) throw phaseError(session, 'run_tests', 'red, green, or refactor');
  const run = scope === 'target' ? await runTarget(root, session) : await runSuite(root, session);
  return result(session, { scope, run });
}
