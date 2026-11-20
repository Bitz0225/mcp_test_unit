import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { validateEditedPlan, type PlanBehavior } from '../plan.js';
import { loadSession, saveSession } from '../sessionStore.js';
import { completeSession } from '../sessionCleanup.js';
import { fileKey, readTestSnapshot } from '../testProtection.js';
import { testIdentity, validateAmendment, type PendingAmendment } from '../amendPlan.js';
import { askApproval, HumanDecisionError, type HandlerContext } from '../humanDecision.js';

const inputSchema = z.object({
  identifier: z.string().regex(/^[a-z0-9_]+$/),
});

export function registerApprovePlanTool(server: McpServer, projectRoot: string): void {
  server.registerTool('approve_plan', {
    description: 'Ask the human to approve or reject the plan through elicitation and record the decision. The AI cannot supply the decision; clients without elicitation are refused.',
    inputSchema,
  }, async (input, ctx: HandlerContext) => {
    try {
      const session = await loadSession(projectRoot, input.identifier);
      if (session.state.phase !== 'approval') throw new Error(`Session is in ${session.state.phase}. approve_plan is only allowed in approval. Next: ${session.summary.nextStep}`);
      const amendment = session.state.amendment as PendingAmendment | undefined;
      const view = ((amendment ? amendment.proposed : session.state.plan) as PlanBehavior[]).map((item) => `- ${item.kind} ${item.filePath} :: ${item.test.name}`).join('\n') || '(no behaviors)';
      const human = await askApproval(ctx, `${amendment ? 'Approve or reject this plan amendment' : 'Approve or reject this test plan'} for ${input.identifier}:\n\n${view}`);
      const decision = human.decision;
      if (amendment) {
        if (decision === 'reject') {
          session.state.phase = amendment.returnPhase;
          session.state.amendment = null;
        } else {
          const prefix = session.state.plan as PlanBehavior[];
          const additions = amendment.proposed;
          const corrections = await validateAmendment(projectRoot, session, additions, amendment.impactEvidence);
          if (corrections.length) return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: 'The amendment needs corrections.', corrections, currentPhase: 'approval', nextStep: 'Ask the human to reject the amendment, then submit a corrected one with amend_plan.' }) }] };
          const snapshots = { ...session.snapshots };
          const directory = (session.state.configuration as { testDirectory?: string }).testDirectory ?? 'test';
          for (const behavior of additions) {
            if (!Object.keys(snapshots).some((path) => fileKey(path) === fileKey(behavior.filePath))) snapshots[behavior.filePath] = await readTestSnapshot(projectRoot, directory, behavior.filePath);
          }
          const nextId = Math.max(0, ...prefix.map((item) => Number(item.id?.slice(1)) || 0));
          const approved = additions.map((item, index) => ({ ...item, id: `b${nextId + index + 1}` }));
          session.snapshots = snapshots;
          session.state.plan = [...prefix, ...approved];
          session.state.behaviors.push(...approved.map((item) => ({ ...item, status: 'pending' })));
          const repairEvidence = (session.state.repairEvidence as Record<string, unknown> | undefined) ?? {};
          for (const behavior of approved) if (behavior.kind === 'repair') {
            const key = testIdentity(behavior.filePath, behavior.test.name);
            repairEvidence[key] = amendment.impactEvidence.find((impact) => testIdentity(impact.filePath, impact.name) === key);
          }
          session.state.repairEvidence = repairEvidence;
          if (amendment.returnPhase !== 'ready' && approved.some((item) => item.kind === 'repair')) {
            const suspended = (session.state.suspendedCycles as object[] | undefined) ?? [];
            suspended.push({ behaviorId: session.state.activeBehaviorId, phase: amendment.returnPhase, postRedSnapshots: session.state.postRedSnapshots, writtenThisCycle: session.state.writtenThisCycle });
            const current = session.state.behaviors.find((item) => item.id === session.state.activeBehaviorId);
            if (current) current.status = 'suspended';
            session.state.suspendedCycles = suspended;
            session.state.activeBehaviorId = null;
            session.state.postRedSnapshots = null;
            session.state.phase = 'ready';
          } else session.state.phase = amendment.returnPhase;
          session.state.amendment = null;
        }
        session.state.approval = { decision, ...(human.comment ? { comment: human.comment } : {}) };
        await saveSession(projectRoot, input.identifier, session);
        return { content: [{ type: 'text', text: JSON.stringify({ currentPhase: session.summary.phase, nextStep: session.summary.nextStep, decision, ...(human.comment ? { comment: human.comment } : {}), behaviors: session.state.behaviors, ...((session.state.configuration as { guarantees?: string }).guarantees === 'reduced' ? { note: 'Reduced guarantees: Generic test names are checked in saved file text; per-test impact cannot be proven.' } : {}) }) }] };
      }
      if (decision === 'reject') {
        session.state.coverageReport = null;
        session.state.plan = [];
        session.state.planLocked = false;
        session.state.phase = 'propose';
      } else {
        const plan = session.state.plan as PlanBehavior[];
        const corrections = validateEditedPlan(
          session.state.coverageReport, plan,
          session.state.relatedTests as { filePath: string; testNames: string[] }[],
          session.state.tags as string[],
          (session.state.configuration as { guarantees?: string }).guarantees === 'reduced',
          session.snapshots,
          (session.state.configuration as { testDirectory?: string }).testDirectory ?? 'test',
          (session.state.configuration as { testFileSuffix?: string }).testFileSuffix,
        );
        if (corrections.length) return { isError: true, content: [{ type: 'text', text: JSON.stringify({
          error: 'The plan does not satisfy the accepted coverage report.', corrections,
          currentPhase: session.state.phase,
          nextStep: 'The human may reject the plan; then resubmit the coverage report.',
        }) }] };
        const snapshots = { ...session.snapshots };
        const directory = (session.state.configuration as { testDirectory?: string }).testDirectory ?? 'test';
        const captured = new Set<string>();
        for (const behavior of plan) {
          const normalized = fileKey(behavior.filePath);
          if (captured.has(normalized)) continue;
          const key = Object.keys(snapshots).find((path) => fileKey(path) === normalized) ?? behavior.filePath;
          snapshots[key] = await readTestSnapshot(projectRoot, directory, behavior.filePath);
          captured.add(normalized);
        }
        const approved = plan.map((behavior, index) => ({
          ...behavior,
          id: `b${index + 1}`,
          test: behavior.kind === 'add'
            ? { name: behavior.test.name, input: behavior.test.input, expectedOutcome: behavior.test.expectedOutcome }
            : { name: behavior.test.name },
        }));
        session.snapshots = snapshots;
        session.state.plan = approved;
        session.state.behaviors = approved.map((behavior) => ({ ...behavior, status: 'pending' }));
        session.state.planLocked = true;
        session.state.phase = approved.length ? 'ready' : 'done';
      }
      session.state.approval = { decision, ...(human.comment ? { comment: human.comment } : {}) };
      await saveSession(projectRoot, input.identifier, session);
      const completion = session.state.phase === 'done'
        ? await completeSession(projectRoot, input.identifier, session, ((session.state.baseline as { warnings?: string[] } | null)?.warnings ?? []).filter((warning) => warning.includes('Out-of-scope widget test')))
        : {};
      return { content: [{ type: 'text', text: JSON.stringify({
        currentPhase: session.summary.phase, nextStep: session.summary.nextStep,
        decision, ...(human.comment ? { comment: human.comment } : {}), planLocked: session.state.planLocked,
        behaviors: session.state.behaviors,
        ...completion,
        ...((session.state.configuration as { guarantees?: string }).guarantees === 'reduced'
          ? { note: 'Reduced guarantees: Generic test names are checked in saved file text; completeness cannot be proven.' } : {}),
      }) }] };
    } catch (error) {
      const session = await loadSession(projectRoot, input.identifier).catch(() => undefined);
      return { isError: true, content: [{ type: 'text', text: JSON.stringify({
        error: error instanceof Error ? error.message : String(error),
        currentPhase: session?.state.phase ?? 'unknown',
        nextStep: session?.summary.nextStep ?? 'Check the session identifier and retry.',
      }) }] };
    }
  });
}
