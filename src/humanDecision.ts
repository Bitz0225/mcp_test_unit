/**
 * Collects real human decisions through MCP elicitation. The AI never supplies the answer.
 *
 * Uses the multi-round-trip flow (protocol revision 2026-07-28): a call without the answer ends with an
 * `input_required` result, the client asks the human and retries the same call with the answer in
 * `ctx.mcpReq.inputResponses`. The SDK's legacy shim runs the same flow for 2025-era clients.
 */
import { createHash } from 'node:crypto';
import { inputRequired, type InputRequiredResult } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

export type ElicitParams = {
  message: string;
  requestedSchema: {
    type: 'object';
    properties: Record<string, { type: 'string'; title?: string; description?: string; enum?: string[] }>;
    required?: string[];
  };
};
const elicitResponseSchema = z.object({
  action: z.enum(['accept', 'decline', 'cancel']),
  content: z.record(z.string(), z.unknown()).optional(),
});
export type ElicitResponse = z.infer<typeof elicitResponseSchema>;
/** Minimal view of the tool-handler context that this module needs. */
export type HandlerContext = { mcpReq?: { inputResponses?: Record<string, unknown> } } | undefined;

export class HumanDecisionError extends Error {}

/** Thrown to end the tool call with an `input_required` result; nothing has been recorded yet. */
export class NeedsHumanInput extends Error {
  constructor(readonly result: InputRequiredResult) { super('Waiting for the human to answer through the client.'); }
}

export type HumanDecision = { decision: 'approve' | 'reject'; comment?: string };

function ask(ctx: HandlerContext, params: ElicitParams): ElicitResponse {
  // The key is bound to the exact question, so an answer to a different proposal is never reused.
  const key = `human_${createHash('sha256').update(params.message).digest('hex').slice(0, 16)}`;
  const raw = ctx?.mcpReq?.inputResponses?.[key];
  if (raw === undefined) throw new NeedsHumanInput(inputRequired({ inputRequests: { [key]: inputRequired.elicit(params) } }));
  const answer = elicitResponseSchema.safeParse(raw);
  // Client input is untrusted: anything unreadable counts as no answer.
  return answer.success ? answer.data : { action: 'cancel' };
}

/** Says what the client sent back, so a human can tell "the client never showed the form" from "I left it empty". */
function received(answer: ElicitResponse): string {
  const fields = Object.keys(answer.content ?? {});
  return `The client answered with action '${answer.action}' and ${fields.length ? `fields: ${fields.join(', ')}` : 'no fields'}.`;
}

/** Asks the human to approve or reject. Decline or cancel records nothing and is reported as no decision. */
export function askApproval(ctx: HandlerContext, message: string): HumanDecision {
  const answer = ask(ctx, {
    // The client adds its own Accept/Decline buttons; Accept only sends the form, so say which control decides.
    message: `${message}\n\nChoose approve or reject in Decision (add a comment if you reject), then press Accept to send it. Decline or Cancel sends nothing and records nothing.`,
    requestedSchema: {
      type: 'object',
      properties: {
        decision: { type: 'string', title: 'Decision', enum: ['approve', 'reject'] },
        comment: { type: 'string', title: 'Comment (shown to the AI when you reject)' },
      },
      required: ['decision'],
    },
  });
  const decision = answer.content?.decision;
  if (answer.action !== 'accept' || (decision !== 'approve' && decision !== 'reject')) throw new HumanDecisionError(`The human did not give a decision. ${received(answer)} Nothing was recorded. If the human saw no form, the client is not showing elicitation requests; otherwise ask the human to choose approve or reject, then call this tool again.`);
  const comment = typeof answer.content?.comment === 'string' ? answer.content.comment.trim() : '';
  return { decision, ...(comment ? { comment } : {}) };
}

export type CoverageDecision = { decision: 'stop' | 'keep-looking'; comment?: string };

/** Asks the human whether the current coverage is enough ("stop") or the AI should look for more tests ("keep-looking", which needs a comment). */
export function askCoverageDecision(ctx: HandlerContext, message: string): CoverageDecision {
  const answer = ask(ctx, {
    message: `${message}\n\nChoose stop to compile the plan with this coverage, or keep-looking and say what is still missing, then press Accept to send it. Decline or Cancel sends nothing and records nothing.`,
    requestedSchema: {
      type: 'object',
      properties: {
        decision: { type: 'string', title: 'Decision', enum: ['stop', 'keep-looking'] },
        comment: { type: 'string', title: 'What is still missing (required for keep-looking)' },
      },
      required: ['decision'],
    },
  });
  const decision = answer.content?.decision;
  if (answer.action !== 'accept' || (decision !== 'stop' && decision !== 'keep-looking')) throw new HumanDecisionError(`The human did not give a decision. ${received(answer)} Nothing was recorded. If the human saw no form, the client is not showing elicitation requests; otherwise ask the human to choose stop or keep-looking, then call this tool again.`);
  const comment = typeof answer.content?.comment === 'string' ? answer.content.comment.trim() : '';
  if (decision === 'keep-looking' && !comment) throw new HumanDecisionError('The human chose keep-looking without saying what is missing. Nothing was recorded. Ask the human for a comment, then call this tool again.');
  return { decision, ...(comment ? { comment } : {}) };
}

/** Asks the human to confirm or decline something. Only an accepted form with confirm chosen counts; anything else is a decline. */
export function askConfirmation(ctx: HandlerContext, message: string): boolean {
  const answer = ask(ctx, {
    message: `${message}\n\nChoose confirm in Confirm, then press Accept to send it. Decline or Cancel refuses.`,
    requestedSchema: { type: 'object', properties: { confirm: { type: 'string', title: 'Confirm', enum: ['confirm', 'decline'] } }, required: ['confirm'] },
  });
  return answer.action === 'accept' && answer.content?.confirm === 'confirm';
}
