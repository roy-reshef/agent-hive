/**
 * The gate of a work item: the checks AgentHive makes on each call of its
 * loop agent.
 *
 * WHAT: the PreToolUse hook of the loop agent (scripts/agenthive-gate.sh)
 * sends each Agent, Bash, Edit, Write and NotebookEdit call here. The loop
 * agent itself may not change files or run commands, except to write the plan
 * file of the item, whose Repositories list AgentHive reads here. It may call
 * only the four agents of the item, and the coder runs only after the plan is
 * approved, its worktrees are made, and at most the rounds of code and review.
 * WHY in code and not only in the prompt: the loop agent decides what comes
 * next, but a prompt cannot make it wait for you. The hook can.
 * WHY a call inside an agent passes: each agent has its own tools
 * (--agents), and the permission mode and the rules of the session still hold.
 * WHY the current settings, not a snapshot: you can raise the round limit
 * while an item waits, and tell it to go on.
 *
 * @module ingest/automation/gate
 */

import path from 'path';
import { LOOP_AGENTS } from './loop-agent.js';
import type { PlanRepo } from './plan-repos.js';
import type { AutomationValues } from './run-args.js';

/** One call of a loop agent, from the hook input. */
export interface GateCall {
  /** The tool, such as Agent or Bash */
  tool: string;
  /** The agent an Agent call starts (subagent_type) */
  agent?: string;
  /** The call comes from inside an agent, not from the loop agent */
  inAgent: boolean;
  /** The file a Write call writes */
  filePath?: string;
  /** The text a Write call writes */
  content?: string;
}

/** What the gate knows about an item. */
export interface GateItem {
  /** The plan file of the item, a full path */
  planFile: string;
  /** AgentHive has the Repositories list of the plan */
  planWritten: boolean;
  /** You approved the plan, or it needed no approval */
  planApproved: boolean;
  /** Each repository of the plan has its worktree */
  reposReady: boolean;
  /** How many times the coder started */
  coderRuns: number;
}

/**
 * The decision on one call: stop it with a reason, or let it go on. A pass
 * can count a coder run, or carry the repositories of a plan to store.
 */
export type GateDecision = { deny: string } | { pass: true; coderRun: boolean; repos?: PlanRepo[] };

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
  const input = body as {
    tool_name?: unknown;
    tool_input?: { subagent_type?: unknown; file_path?: unknown; content?: unknown };
    agent_id?: unknown;
    agent_type?: unknown;
  };
  if (typeof input.tool_name !== 'string') return null;
  const agent = input.tool_input?.subagent_type;
  const filePath = input.tool_input?.file_path;
  const content = input.tool_input?.content;
  return {
    tool: input.tool_name,
    ...(typeof agent === 'string' && { agent }),
    inAgent: typeof input.agent_id === 'string' || typeof input.agent_type === 'string',
    ...(typeof filePath === 'string' && { filePath }),
    ...(typeof content === 'string' && { content }),
  };
}

/**
 * True when a call is the loop agent writing the plan file of its item.
 *
 * @param call     - The call
 * @param planFile - The plan file of the item, a full path
 */
export function isPlanWrite(call: GateCall, planFile: string): boolean {
  return !call.inAgent && call.tool === 'Write' && typeof call.filePath === 'string' && path.resolve(call.filePath) === planFile;
}

/**
 * The decision on one call of the loop agent of an item.
 *
 * @param call      - The call
 * @param item      - The plan, its worktrees and the coder runs of the item
 * @param values    - The current settings of the item's profile
 * @param readPlan  - The repositories of a plan text, or why they are not valid (plan-repos.ts)
 */
export function gateDecision(
  call: GateCall,
  item: GateItem,
  values: AutomationValues,
  readPlan: (text: string) => PlanRepo[] | { error: string },
): GateDecision {
  if (call.inAgent) return PASS;
  if (isPlanWrite(call, item.planFile)) {
    if (item.planApproved) return { deny: 'The plan is approved, so it does not change now. Do not write the plan file again.' };
    const repos = readPlan(call.content ?? '');
    return 'error' in repos ? { deny: `AgentHive did not take the plan: ${repos.error}` } : { pass: true, coderRun: false, repos };
  }
  if (LOOP_BLOCKED.has(call.tool)) {
    return { deny: 'The loop agent does not change files or run commands, except to write the plan file. Give this work to one of your agents.' };
  }
  if (call.tool !== 'Agent' && call.tool !== 'Task') return PASS;
  const names = Object.values(LOOP_AGENTS);
  if (!call.agent || !names.includes(call.agent)) {
    return { deny: `Use only the agents of this work item: ${names.join(', ')}.` };
  }
  if (call.agent !== LOOP_AGENTS.code) return PASS;
  if (!item.planWritten) {
    return { deny: `Write the plan of the planner, with its Repositories list, to ${item.planFile} first.` };
  }
  if (!item.planApproved) {
    return { deny: 'The plan is not approved. Tell the user to approve it on the session page of this item in AgentHive, and stop.' };
  }
  if (!item.reposReady) {
    return { deny: 'AgentHive is making the worktrees of the plan. Stop now: AgentHive tells you when they are ready.' };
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
