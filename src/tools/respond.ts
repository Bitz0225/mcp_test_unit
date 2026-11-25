import type { InputRequiredResult } from '@modelcontextprotocol/server';
import { NeedsHumanInput } from '../humanDecision.js';
import { EXIT_CODE_NOTE, loadSession, reducedNote } from '../sessionStore.js';

type ToolResult = { isError?: true; content: { type: 'text'; text: string }[] };

/** MCP tool result carrying one JSON body. */
export function reply(body: unknown, isError = false): ToolResult {
  return { ...(isError ? { isError: true as const } : {}), content: [{ type: 'text', text: JSON.stringify(body) }] };
}

/**
 * Error result with the session's current phase and next step; in Generic sessions it always carries a reduced-guarantees note.
 * A pending human question is passed through as the `input_required` result instead.
 */
export async function replyError(root: string, identifier: string, error: unknown, note = EXIT_CODE_NOTE): Promise<ToolResult | InputRequiredResult> {
  if (error instanceof NeedsHumanInput) return error.result;
  const session = await loadSession(root, identifier).catch(() => undefined);
  return reply({
    error: error instanceof Error ? error.message : String(error),
    currentPhase: session?.state.phase ?? 'unknown',
    nextStep: session?.summary.nextStep ?? 'Check the session identifier and retry.',
    ...reducedNote(session, note),
  }, true);
}

/** Runs a tool body and turns a thrown error into `replyError`. */
export async function handle(
  root: string,
  identifier: string,
  work: () => Promise<unknown>,
  note?: string,
): Promise<ToolResult | InputRequiredResult> {
  try { return reply(await work()); }
  catch (error) { return replyError(root, identifier, error, note); }
}
