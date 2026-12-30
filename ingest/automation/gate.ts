/**
 * The gate of a work item: the checks AgentHive makes on each call of its
 * loop agent.
 *
 * WHAT: the PreToolUse hook of the loop agent (scripts/agenthive-gate.sh)
 * sends each Agent, Bash, Edit, Write and NotebookEdit call here. The loop
 * agent itself may not change files or run commands, it may call only the
 * four agents of the item, and the coder runs only after you approve the plan
 * and at most the rounds of code and review.
 * WHY in code and not only in the prompt: the loop agent decides what comes
 * next, but a prompt cannot make it wait for you. The hook can.
 * WHY a call inside an agent passes: each agent has its own tools
 * (--agents), and the permission mode and the rules of the session still hold.
 * WHY the current settings, not a snapshot: you can raise the round limit or
 * turn the plan approval off while an item waits, and tell it to go on.
 *
 * @module ingest/automation/gate
 */

import { LOOP_AGENTS } from './loop-agent.js';
import type { AutomationValues } from './run-args.js';

/** One call of a loop agent, from the hook input. */
export interface GateCall {
  /** The tool, such as Agent or Bash */
  tool: string;
  /** The agent an Agent call starts (subagent_type) */
  agent?: string;
  /** The call comes from inside an agent, not from the loop agent */
  inAgent: boolean;
}

/** What the gate knows about an item. */
export interface GateItem {
  planApproved: boolean;
  /** How many times the coder started */
  coderRuns: number;
}

/** The decision on one call: stop it with a reason, or let it go on (and count a coder run). */
export type GateDecision = { deny: string } | { pass: true; coderRun: boolean };

/** The tools that the loop agent itself may not use. */
const LOOP_BLOCKED = new Set(['Bash', 'Edit', 'Write', 'NotebookEdit', 'Monitor']);

const PASS: GateDecision = { pass: true, coderRun: false };

/**
 * The call in a hook input, or null when it is not one.
 *
 * @param body - The PreToolUse hook input (JSON)
 */
export function parseGateCall(body: unknown): GateCall | null {
  if (!body || typeof body !== 'object') return null;
  const input = body as { tool_name?: unknown; tool_input?: { subagent_type?: unknown }; agent_id?: unknown; agent_type?: unknown };
  if (typeof input.tool_name !== 'string') return null;
  const agent = input.tool_input?.subagent_type;
  return {
    tool: input.tool_name,
    ...(typeof agent === 'string' && { agent }),
    inAgent: typeof input.agent_id === 'string' || typeof input.agent_type === 'string',
  };
}

/**
 * The decision on one call of the loop agent of an item.
 *
 * @param call   - The call
 * @param item   - The plan approval and the coder runs of the item
 * @param values - The current settings of the item's profile
 */
export function gateDecision(call: GateCall, item: GateItem, values: AutomationValues): GateDecision {
  if (call.inAgent) return PASS;
  if (LOOP_BLOCKED.has(call.tool)) {
    return { deny: 'The loop agent does not change files or run commands. Give this work to one of your agents.' };
  }
  if (call.tool !== 'Agent' && call.tool !== 'Task') return PASS;
  const names = Object.values(LOOP_AGENTS);
  if (!call.agent || !names.includes(call.agent)) {
    return { deny: `Use only the agents of this work item: ${names.join(', ')}.` };
  }
  if (call.agent !== LOOP_AGENTS.code) return PASS;
  if (values['approvals.afterPlan'] === true && !item.planApproved) {
    return { deny: 'The plan is not approved. Tell the user to approve it on the session page of this item in AgentHive, and stop.' };
  }
  const rounds = Number(values['limits.reviewRounds']);
  if (item.coderRuns >= rounds) {
    return { deny: `The coder ran ${rounds} times for this item, which is the limit in Settings > Automation > Limits. Tell the user what is still open, and stop.` };
  }
  return { pass: true, coderRun: true };
}

/**
 * The hook answer of a decision: {} lets the call go on, so the permission
 * mode and the rules decide as usual.
 *
 * @param decision - The decision
 */
export function gateAnswer(decision: GateDecision): Record<string, unknown> {
  if (!('deny' in decision)) return {};
  return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: decision.deny } };
}
