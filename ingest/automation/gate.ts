/**
 * The gate of a work item: the checks AgentHive makes on each call of its
 * loop agent.
 *
 * WHAT: the PreToolUse hook of the loop agent (scripts/agenthive-gate.sh)
 * sends each Agent, SendMessage, Bash, Edit, Write and NotebookEdit call
 * here. The loop agent itself may not change files, run commands or resume an
 * agent, except to write the plan file (AgentHive reads its Repositories and
 * Checks lists here) and the lessons file (AgentHive stores its rules). It may
 * start only the five agents of the item, and the gate counts the loops:
 * - the plan goes to the plan-critic before the plan file, at most
 *   "Plan critic rounds" times;
 * - the coder runs after the plan is approved and its worktrees are made, and
 *   again only after AgentHive checked its work;
 * - before the code-critic, AgentHive runs the checks of the plan (see
 *   checks.ts). A failure goes back to the loop agent for the coder, at most
 *   "Check fix tries" times in a row;
 * - the code-critic runs at most "Code critic rounds" times.
 * WHY in code and not only in the prompt: the loop agent decides what comes
 * next, but a prompt cannot make it wait for you, or stop a loop. The hook can.
 * WHY a call inside an agent passes: each agent has its own tools
 * (--agents), and the permission mode and the rules of the session still hold.
 * WHY the current settings, not a snapshot: you can raise a limit while an
 * item waits, and tell it to go on.
 *
 * @module ingest/automation/gate
 */

import path from 'path';
import { LOOP_AGENTS } from './loop-agent.js';
import type { Lesson } from './lessons.js';
import type { PlanParts } from './plan-repos.js';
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

/** The rounds of the loops of an item, as the gate counts them. */
export interface ItemLoops {
  /** How many times the plan-critic started */
  planCriticRuns: number;
  /** How many times the code-critic started */
  codeCriticRuns: number;
  /** How many times in a row the checks failed */
  checkFails: number;
  /** The coder ran, and its work was not checked yet */
  coderUnchecked: boolean;
}

/** What the gate knows about an item. */
export interface GateItem extends ItemLoops {
  /** The plan file of the item, a full path */
  planFile: string;
  /** The lessons file of the item, a full path */
  lessonsFile: string;
  /** AgentHive has the Repositories list of the plan */
  planWritten: boolean;
  /** You approved the plan, or it needed no approval */
  planApproved: boolean;
  /** Each repository of the plan has its worktree */
  reposReady: boolean;
  /** How many times the coder started */
  coderRuns: number;
}

/** The agent whose start a pass counts. */
export type CountedAgent = 'planCritic' | 'coder' | 'codeCritic';

/**
 * The decision on one call: stop it with a reason, or let it go on. A pass
 * can count the start of an agent, carry the plan or the lessons to store,
 * or ask AgentHive to run the checks first (the code critic).
 */
export type GateDecision =
  | { deny: string }
  | { pass: true; counts?: CountedAgent; plan?: PlanParts; lessons?: Lesson[]; runChecks?: boolean };

/** The tools that the loop agent itself may not use. */
const LOOP_BLOCKED = new Set(['Bash', 'Edit', 'Write', 'NotebookEdit', 'Monitor']);

const PASS: GateDecision = { pass: true };

/** Where you change the limits. */
const LIMITS = 'Settings > Automation > Limits';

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
 * True when a call is the loop agent writing one file of its item, such as
 * the plan file.
 *
 * @param call - The call
 * @param file - The file, a full path
 */
export function isPlanWrite(call: GateCall, file: string): boolean {
  return !call.inAgent && call.tool === 'Write' && typeof call.filePath === 'string' && path.resolve(call.filePath) === file;
}

/** What reads the plan and the lessons for the gate (plan-repos.ts, lessons.ts). */
export interface GateReaders {
  plan: (text: string) => PlanParts | { error: string };
  lessons: (text: string) => Lesson[] | { error: string };
}

/**
 * The decision on the start of the coder: after the plan is approved and its
 * worktrees are made, and again only after AgentHive checked its work.
 *
 * @param item   - What the gate knows about the item
 * @param values - The current settings of the item's profile
 */
function coderDecision(item: GateItem, values: AutomationValues): GateDecision {
  if (!item.planWritten) return { deny: `Write the plan of the planner, with its Repositories list, to ${item.planFile} first.` };
  if (!item.planApproved) {
    return { deny: 'The plan is not approved. Tell the user to approve it on the session page of this item in AgentHive, and stop.' };
  }
  if (!item.reposReady) return { deny: 'AgentHive is making the worktrees of the plan. Stop now: AgentHive tells you when they are ready.' };
  if (item.coderUnchecked) {
    return { deny: `The coder ran, and AgentHive did not check its work yet. Call the ${LOOP_AGENTS.codeCritic}: AgentHive runs the checks first.` };
  }
  const tries = Number(values['limits.checkFixTries']);
  if (item.checkFails >= tries) {
    return { deny: `The checks failed ${tries} times in a row, which is the limit in ${LIMITS}. Tell the user what still fails, and stop. When the user says it is fixed, call the ${LOOP_AGENTS.codeCritic}: AgentHive runs the checks again.` };
  }
  return { pass: true, counts: 'coder' };
}

/**
 * The decision on the start of the code critic: after the coder, within its
 * round limit. A pass asks AgentHive to run the checks first (see
 * checksDecision).
 * WHY no limit of check tries here: at that limit the coder may not run, but
 * the checks may run again after you fixed the code yourself.
 *
 * @param item   - What the gate knows about the item
 * @param values - The current settings of the item's profile
 */
function codeCriticDecision(item: GateItem, values: AutomationValues): GateDecision {
  if (!item.reposReady || item.coderRuns === 0) return { deny: `Call the ${LOOP_AGENTS.code} first.` };
  const rounds = Number(values['limits.codeCriticRounds']);
  if (item.codeCriticRuns >= rounds) {
    return { deny: `The code critic ran ${rounds} times for this item, which is the limit in ${LIMITS}. Tell the user what is still open, and stop.` };
  }
  return { pass: true, runChecks: true };
}

/**
 * The decision on one call of the loop agent of an item.
 *
 * @param call    - The call
 * @param item    - The plan, its worktrees and the loops of the item
 * @param values  - The current settings of the item's profile
 * @param readers - Read the plan and the lessons of a Write
 */
export function gateDecision(call: GateCall, item: GateItem, values: AutomationValues, readers: GateReaders): GateDecision {
  if (call.inAgent) return PASS;
  if (isPlanWrite(call, item.planFile)) {
    if (item.planApproved) return { deny: 'The plan is approved, so it does not change now. Do not write the plan file again.' };
    if (Number(values['limits.planCriticRounds']) > 0 && item.planCriticRuns === 0) {
      return { deny: `Give the plan to the ${LOOP_AGENTS.planCritic} first, then write it here.` };
    }
    const plan = readers.plan(call.content ?? '');
    return 'error' in plan ? { deny: `AgentHive did not take the plan: ${plan.error}` } : { pass: true, plan };
  }
  if (isPlanWrite(call, item.lessonsFile)) {
    const lessons = readers.lessons(call.content ?? '');
    return 'error' in lessons ? { deny: `AgentHive did not take the lessons: ${lessons.error}` } : { pass: true, lessons };
  }
  if (LOOP_BLOCKED.has(call.tool)) {
    return { deny: 'The loop agent does not change files or run commands, except to write the plan file and the lessons file. Give this work to one of your agents.' };
  }
  if (call.tool === 'SendMessage') return { deny: 'Do not resume an agent. Start a new one, and give it all it needs in its prompt.' };
  if (call.tool !== 'Agent' && call.tool !== 'Task') return PASS;
  const names: string[] = Object.values(LOOP_AGENTS);
  if (!call.agent || !names.includes(call.agent)) {
    return { deny: `Use only the agents of this work item: ${names.join(', ')}.` };
  }
  if (call.agent === LOOP_AGENTS.planCritic) {
    const rounds = Number(values['limits.planCriticRounds']);
    if (rounds === 0) return { deny: `The plan critic is off in ${LIMITS}. Write the plan to ${item.planFile}.` };
    if (item.planCriticRuns >= rounds) {
      return { deny: `The plan critic ran ${rounds} times, which is the limit in ${LIMITS}. Write the plan to ${item.planFile} with the findings that are still open, and show them to the user.` };
    }
    return { pass: true, counts: 'planCritic' };
  }
  if (call.agent === LOOP_AGENTS.code) return coderDecision(item, values);
  if (call.agent === LOOP_AGENTS.codeCritic) return codeCriticDecision(item, values);
  return PASS;
}

/** What the checks did, as the gate needs it. */
export interface ChecksOutcome {
  /** True when every check passed, or the plan has none */
  ok: boolean;
  /** The failed checks in words (see checks.ts checksReport) */
  report: string;
}

/**
 * The decision on the code critic after the checks ran.
 *
 * WHAT: when they pass, the code critic starts. When one fails, the call is
 * refused with the output for the coder, or, at the limit of tries, with the
 * order to ask the user.
 *
 * @param outcome   - What the checks did
 * @param failsNow  - How many times in a row they failed, this time counted
 * @param values    - The current settings of the item's profile
 */
export function checksDecision(outcome: ChecksOutcome, failsNow: number, values: AutomationValues): GateDecision {
  if (outcome.ok) return { pass: true, counts: 'codeCritic' };
  const tries = Number(values['limits.checkFixTries']);
  const next = failsNow >= tries
    ? `They failed ${tries} times in a row, which is the limit in ${LIMITS}. Tell the user what still fails, and stop.`
    : `Write a new instruction for the ${LOOP_AGENTS.code} with this output (what failed, what to do now, what not to change), then call the ${LOOP_AGENTS.codeCritic} again. Try ${failsNow} of ${tries}.`;
  return { deny: `The checks of the plan failed, so the code critic did not start. ${next}\n\n${outcome.report}` };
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
