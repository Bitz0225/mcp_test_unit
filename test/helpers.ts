import type { McpServer } from '@modelcontextprotocol/server';
import type * as z from 'zod/v4';
import type { ElicitParams, ElicitResponse } from '../src/humanDecision.ts';

/** Shared test helpers. Fake handler contexts stand in for an MCP client's elicitation answer. */
export function human(content: ElicitResponse['content'], action: ElicitResponse['action'] = 'accept') {
  const asked: ElicitParams[] = [];
  return { asked, mcpReq: { elicitInput: async (params: ElicitParams): Promise<ElicitResponse> => { asked.push(params); return { action, content }; } } };
}
export const approves = (comment?: string) => human({ decision: 'approve', ...(comment ? { comment } : {}) });
export const rejects = (comment?: string) => human({ decision: 'reject', ...(comment ? { comment } : {}) });
export const confirms = () => human({ confirm: 'confirm' });
export const declines = () => human({ confirm: 'decline' });
export const dismissed = () => human(undefined, 'cancel');
export const unsupported = () => ({ mcpReq: { elicitInput: async (): Promise<ElicitResponse> => { throw new Error('Client does not support elicitation'); } } });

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
