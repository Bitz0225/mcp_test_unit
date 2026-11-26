import type { McpServer } from '@modelcontextprotocol/server';
import type * as z from 'zod/v4';
import type { ElicitParams, ElicitResponse } from '../src/humanDecision.ts';

/**
 * Shared test helpers. A fake handler context stands in for a client retrying the call with the human's answer:
 * it answers whatever key the server asks for with the same response.
 */
export function human(content: ElicitResponse['content'], action: ElicitResponse['action'] = 'accept') {
  const answer: ElicitResponse = { action, ...(content ? { content } : {}) };
  return { mcpReq: { inputResponses: new Proxy({}, { get: () => answer }) as Record<string, unknown> } };
}

/** The elicitation questions in an `input_required` tool result (the first round, before the human answers). */
export function questions(result: unknown): ElicitParams[] {
  const requests = (result as { resultType?: string; inputRequests?: Record<string, { params: ElicitParams }> });
  if (requests.resultType !== 'input_required' || !requests.inputRequests) throw new Error('Expected an input_required result.');
  return Object.values(requests.inputRequests).map((request) => request.params);
}
export const approves = (comment?: string) => human({ decision: 'approve', ...(comment ? { comment } : {}) });
export const rejects = (comment?: string) => human({ decision: 'reject', ...(comment ? { comment } : {}) });
export const stops = () => human({ decision: 'stop' });
export const keepsLooking = (comment?: string) => human({ decision: 'keep-looking', ...(comment ? { comment } : {}) });
export const confirms = () => human({ confirm: 'confirm' });
export const declines = () => human(undefined, 'decline');
export const dismissed = () => human(undefined, 'cancel');

type ToolResult = { isError?: boolean; content: { type: string; text: string }[] };
type RegisteredTool = {
  handler: (args: object, ctx?: object) => Promise<ToolResult>;
  inputSchema: z.ZodType;
};

/** A registered tool, so tests can call its handler directly. The SDK keeps `_registeredTools` private; tests reach it on purpose. */
export function registeredTool(server: McpServer, name: string): RegisteredTool {
  const tools = (server as unknown as { _registeredTools: Record<string, RegisteredTool | undefined> })._registeredTools;
  const tool = tools[name];
  if (!tool) throw new Error(`Tool ${name} is not registered.`);
  return tool;
}

/** Loose view of a union-typed result, so a test can assert on fields of the branch it expects. */
export function view(value: unknown): Record<string, any> { // any: assertions read arbitrary result fields; test-only
  return value as Record<string, any>; // any: see above
}

/** Callback shape for the per-test session fixtures. */
export type SessionAction = (root: string, identifier: string) => Promise<void>;
