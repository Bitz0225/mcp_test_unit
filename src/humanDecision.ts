/** Collects real human decisions through MCP elicitation. The AI never supplies the answer. */

export type ElicitParams = {
  mode?: 'form';
  message: string;
  requestedSchema: {
    type: 'object';
    properties: Record<string, { type: 'string'; title?: string; description?: string; enum?: string[] }>;
    required?: string[];
  };
};
export type ElicitResponse = { action: 'accept' | 'decline' | 'cancel'; content?: Record<string, unknown> };
export type ElicitFn = (params: ElicitParams) => Promise<ElicitResponse>;
/** Minimal view of the tool-handler context that this module needs. */
export type HandlerContext = { mcpReq?: { elicitInput?: ElicitFn } } | undefined;

export class HumanDecisionError extends Error {}

export type HumanDecision = { decision: 'approve' | 'reject'; comment?: string };

function elicitor(ctx: HandlerContext): ElicitFn {
  const elicit = ctx?.mcpReq?.elicitInput;
  if (!elicit) throw new HumanDecisionError('This request needs a human decision, but the client did not provide an elicitation channel. Use an MCP client that supports elicitation; the server refuses to continue without it.');
  return elicit;
}

async function ask(ctx: HandlerContext, params: ElicitParams): Promise<ElicitResponse> {
  const elicit = elicitor(ctx);
  try { return await elicit(params); }
  catch (error) {
    throw new HumanDecisionError(`The human decision could not be collected: ${error instanceof Error ? error.message : String(error)}. Make sure the client supports elicitation; the server refuses to continue without it.`);
  }
}

/** Asks the human to approve or reject. Decline or cancel records nothing and is reported as no decision. */
export async function askApproval(ctx: HandlerContext, message: string): Promise<HumanDecision> {
  const answer = await ask(ctx, {
    message,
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
  if (answer.action !== 'accept' || (decision !== 'approve' && decision !== 'reject')) throw new HumanDecisionError('The human did not give a decision. Nothing was recorded. Ask the human to decide, then call this tool again.');
  const comment = typeof answer.content?.comment === 'string' ? answer.content.comment.trim() : '';
  return { decision, ...(comment ? { comment } : {}) };
}

/** Asks the human to confirm or decline something. Anything but an explicit confirmation is a decline. */
export async function askConfirmation(ctx: HandlerContext, message: string): Promise<boolean> {
  const answer = await ask(ctx, {
    message,
    requestedSchema: { type: 'object', properties: { confirm: { type: 'string', title: 'Confirm', enum: ['confirm', 'decline'] } }, required: ['confirm'] },
  });
  return answer.action === 'accept' && answer.content?.confirm === 'confirm';
}
