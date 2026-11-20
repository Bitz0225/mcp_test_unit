/** Fake handler contexts standing in for an MCP client's elicitation answer. */
export function human(content, action = 'accept') {
  const asked = [];
  return { asked, mcpReq: { elicitInput: async (params) => { asked.push(params); return { action, content }; } } };
}
export const approves = (comment) => human({ decision: 'approve', ...(comment ? { comment } : {}) });
export const rejects = (comment) => human({ decision: 'reject', ...(comment ? { comment } : {}) });
export const confirms = () => human({ confirm: 'confirm' });
export const declines = () => human({ confirm: 'decline' });
export const dismissed = () => human(undefined, 'cancel');
export const unsupported = () => ({ mcpReq: { elicitInput: async () => { throw new Error('Client does not support elicitation'); } } });
