import { askConfirmation, type HandlerContext } from './humanDecision.js';
import { deleteSession, loadSession } from './sessionStore.js';

/**
 * Deletes one abandoned session file after the human confirms. Tests and source are never touched;
 * the response lists the bound test files so the human can clean up by hand.
 */
export async function cancelSession(root: string, identifier: string, ctx?: HandlerContext) {
  // A damaged session file must stay cancelable, so a failed load only loses the detail below.
  const session = await loadSession(root, identifier).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') throw error;
    return undefined;
  });
  const phase = session?.summary.phase ?? 'unknown (the session file could not be read)';
  const files = session ? [...new Set(session.state.behaviors.map((item) => item.filePath))] : [];
  if (!askConfirmation(ctx, `Cancel session ${identifier} (phase: ${phase})? Only its session file is deleted; test and source files stay as they are.${files.length ? `\n\nBound test files that may need manual cleanup:\n${files.map((file) => `- ${file}`).join('\n')}` : ''}`)) {
    return { cancelled: false, guidance: 'The human did not confirm. Nothing was deleted. Continue the session or ask the human again.' };
  }
  await deleteSession(root, identifier);
  return {
    cancelled: true,
    identifier,
    testFilesLeftInPlace: files,
    nextStep: 'The session is gone. Call create_session to start over for the target; written test files remain, so review them first.',
  };
}
