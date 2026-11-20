import { getSessionStatus } from '../sessionStore.js';

export async function discoveryError(projectRoot: string, identifier: string, error: unknown): Promise<object> {
  const summary = await getSessionStatus(projectRoot, identifier).then((result) => result.summary).catch(() => undefined);
  return {
    error: error instanceof Error ? error.message : String(error),
    currentPhase: summary?.phase ?? 'unknown',
    nextStep: summary?.nextStep ?? 'Check the session identifier and project files.',
  };
}
