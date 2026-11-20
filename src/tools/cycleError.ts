import { loadSession } from '../sessionStore.js';

export async function cycleError(root: string, identifier: string, error: unknown): Promise<object> {
  const session = await loadSession(root, identifier).catch(() => undefined);
  return {
    error: error instanceof Error ? error.message : String(error),
    currentPhase: session?.state.phase ?? 'unknown',
    nextStep: session?.summary.nextStep ?? 'Check the session identifier and retry.',
    ...((session?.state.configuration as { guarantees?: string } | undefined)?.guarantees === 'reduced'
      ? { note: 'Reduced guarantees: Generic mode uses whole-suite exit codes and cannot identify one failing test.' } : {}),
  };
}
