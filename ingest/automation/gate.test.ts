/**
 * Gate tests
 *
 * WHY: the gate is what makes the loop agent wait for you. The coder must not
 * start before the plan is written, approved and its worktrees are made, or
 * past the round limit. The loop agent must not change files itself, except
 * the plan file, whose Repositories list AgentHive must check. Calls inside an
 * agent must pass.
 */

import { describe, expect, it } from 'vitest';
import { gateAnswer, gateDecision, isPlanWrite, parseGateCall, type GateCall, type GateItem } from './gate.js';
import { planRepos } from './plan-repos.js';
import { automationValues } from './settings.js';

const values = automationValues(new Map());
const PLAN_FILE = '/w/.agenthive-worktrees/RES-1/plan.md';
const item = (over: Partial<GateItem> = {}): GateItem => ({
  planFile: PLAN_FILE, planWritten: true, planApproved: true, reposReady: true, coderRuns: 0, ...over,
});
const readPlan = (text: string) => planRepos(text, ['app']);
const decide = (call: GateCall, over: Partial<GateItem> = {}, settings = values) => gateDecision(call, item(over), settings, readPlan);
const agent = (name: string): GateCall => ({ tool: 'Agent', agent: name, inAgent: false });
const writePlan = (content: string): GateCall => ({ tool: 'Write', inAgent: false, filePath: PLAN_FILE, content });

describe('parseGateCall', () => {
  it('reads the tool, the agent, the file and text of a write, and whether the call is inside an agent', () => {
    expect(parseGateCall({ tool_name: 'Agent', tool_input: { subagent_type: 'coder', prompt: 'x' } })).toEqual(agent('coder'));
    expect(parseGateCall({ tool_name: 'Bash', tool_input: { command: 'ls' }, agent_id: 'a1', agent_type: 'coder' }))
      .toEqual({ tool: 'Bash', inAgent: true });
    expect(parseGateCall({ tool_name: 'Write', tool_input: { file_path: PLAN_FILE, content: 'x' } })).toEqual(writePlan('x'));
  });

  it('refuses an input with no tool', () => {
    expect(parseGateCall(null)).toBeNull();
    expect(parseGateCall({ tool_input: {} })).toBeNull();
  });
});

describe('isPlanWrite', () => {
  it('is a Write of the loop agent to the plan file only', () => {
    expect(isPlanWrite(writePlan('x'), PLAN_FILE)).toBe(true);
    expect(isPlanWrite({ ...writePlan('x'), filePath: '/w/.agenthive-worktrees/RES-1/app/../plan.md' }, PLAN_FILE)).toBe(true);
    expect(isPlanWrite({ ...writePlan('x'), filePath: '/w/.agenthive-worktrees/RES-1/app/plan.md' }, PLAN_FILE)).toBe(false);
    expect(isPlanWrite({ ...writePlan('x'), tool: 'Edit' }, PLAN_FILE)).toBe(false);
    expect(isPlanWrite({ ...writePlan('x'), inAgent: true }, PLAN_FILE)).toBe(false);
  });
});

describe('gateDecision', () => {
  it('lets the loop agent write the plan file, and gives its repositories', () => {
    expect(decide(writePlan('# Plan\n## Repositories\n- app\n'), { planWritten: false, planApproved: false })).toEqual({
      pass: true, coderRun: false, repos: [{ path: 'app', kind: 'existing', url: '' }],
    });
  });

  it('refuses a plan whose Repositories list is missing or wrong, with the reason', () => {
    expect(decide(writePlan('# Plan'), { planWritten: false, planApproved: false })).toEqual({ deny: expect.stringContaining('no "Repositories" section') });
    expect(decide(writePlan('## Repositories\n- web'), { planWritten: false, planApproved: false }))
      .toEqual({ deny: expect.stringContaining('web is not a repository in the work folder') });
  });

  it('refuses a new plan after the approval', () => {
    expect(decide(writePlan('## Repositories\n- app'))).toEqual({ deny: expect.stringContaining('The plan is approved') });
  });

  it('stops the coder until the plan is written, approved and its worktrees are made', () => {
    expect(decide(agent('coder'), { planWritten: false, planApproved: false, reposReady: false })).toEqual({ deny: expect.stringContaining(PLAN_FILE) });
    expect(decide(agent('coder'), { planApproved: false, reposReady: false })).toEqual({ deny: expect.stringContaining('not approved') });
    expect(decide(agent('coder'), { reposReady: false })).toEqual({ deny: expect.stringContaining('making the worktrees') });
    expect(decide(agent('coder'))).toEqual({ pass: true, coderRun: true });
  });

  it('stops the coder after the rounds of code and review', () => {
    expect(decide(agent('coder'), { coderRuns: 2 })).toEqual({ deny: expect.stringContaining('ran 2 times') });
    expect(decide(agent('coder'), { coderRuns: 2 }, { ...values, 'limits.reviewRounds': 3 })).toEqual({ pass: true, coderRun: true });
  });

  it('lets the other agents start at any time, and counts no coder run', () => {
    for (const name of ['sanitizer', 'planner', 'reviewer']) {
      expect(decide(agent(name), { planWritten: false, planApproved: false, reposReady: false })).toEqual({ pass: true, coderRun: false });
    }
  });

  it('stops other agents, and an Agent call with no agent', () => {
    expect(decide(agent('general-purpose'))).toEqual({ deny: expect.stringContaining('sanitizer, planner, coder, reviewer') });
    expect(decide({ tool: 'Agent', inAgent: false })).toHaveProperty('deny');
    expect(decide({ tool: 'Task', agent: 'coder', inAgent: false }, { planApproved: false })).toHaveProperty('deny');
  });

  it('stops the loop agent from changing other files or running commands, but not its agents', () => {
    for (const tool of ['Bash', 'Edit', 'Write', 'NotebookEdit', 'Monitor']) {
      expect(decide({ tool, inAgent: false, filePath: '/w/x.md' }), tool).toHaveProperty('deny');
      expect(decide({ tool, inAgent: true, filePath: PLAN_FILE }), tool).toEqual({ pass: true, coderRun: false });
    }
    expect(decide({ tool: 'Read', inAgent: false })).toEqual({ pass: true, coderRun: false });
  });
});

describe('gateAnswer', () => {
  it('gives no decision for a pass, and a deny with its reason', () => {
    expect(gateAnswer({ pass: true, coderRun: true })).toEqual({});
    expect(gateAnswer({ deny: 'No.' })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'No.' },
    });
  });
});
