import { deleteSession, type SessionRecord } from './sessionStore.js';

/**
 * Called once when a session reaches `done` (the session must already be saved so the summary is current).
 * Builds the final summary, then deletes only the session's own file. A failed deletion is reported, not hidden.
 */
export async function completeSession(root: string, identifier: string, session: SessionRecord, outOfScopeWarnings: string[]) {
  // Guard tests never had a failing Red; list them so the human can see which ones.
  const guardTests = session.state.behaviors.flatMap((item) => (item.kind === 'add' && item.guard ? [{ id: item.id, name: item.test.name, reason: item.guard.reason }] : []));
  const finalSummary = { ...session.summary, outOfScopeWarnings: [...new Set(outOfScopeWarnings)], changedTestDiffs: session.state.changedTestDiffs ?? [], guardTests };
  try {
    await deleteSession(root, identifier);
    return { finalSummary, sessionFileDeleted: true };
  } catch (error) {
    return {
      finalSummary,
      sessionFileDeleted: false,
      cleanupError: `Could not delete the session file: ${error instanceof Error ? error.message : String(error)}. The summary above is final; delete test_sessions/${identifier}.json manually.`,
    };
  }
}
