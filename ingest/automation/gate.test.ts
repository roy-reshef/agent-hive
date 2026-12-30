/**
 * Gate tests
 *
 * WHY: the gate is what makes the loop agent wait for you. The coder must not
 * start before the plan approval or past the round limit, the loop agent must
 * not change files itself, and calls inside an agent must pass.
 */

import { describe, expect, it } from 'vitest';
import { gateAnswer, gateDecision, parseGateCall, type GateCall } from './gate.js';
import { automationValues } from './settings.js';

const values = automationValues(new Map());
const open = { planApproved: false, coderRuns: 0 };
const approved = { planApproved: true, coderRuns: 0 };
const agent = (name: string): GateCall => ({ tool: 'Agent', agent: name, inAgent: false });

describe('parseGateCall', () => {
  it('reads the tool, the agent and whether the call is inside an agent', () => {
    expect(parseGateCall({ tool_name: 'Agent', tool_input: { subagent_type: 'coder', prompt: 'x' } })).toEqual(agent('coder'));
    expect(parseGateCall({ tool_name: 'Bash', tool_input: { command: 'ls' }, agent_id: 'a1', agent_type: 'coder' }))
      .toEqual({ tool: 'Bash', inAgent: true });
  });

  it('refuses an input with no tool', () => {
    expect(parseGateCall(null)).toBeNull();
    expect(parseGateCall({ tool_input: {} })).toBeNull();
  });
});

describe('gateDecision', () => {
  it('stops the coder until the plan is approved', () => {
    expect(gateDecision(agent('coder'), open, values)).toEqual({ deny: expect.stringContaining('not approved') });
    expect(gateDecision(agent('coder'), approved, values)).toEqual({ pass: true, coderRun: true });
  });

  it('lets the coder start with no approval when the setting is off', () => {
    expect(gateDecision(agent('coder'), open, { ...values, 'approvals.afterPlan': false })).toEqual({ pass: true, coderRun: true });
  });

  it('stops the coder after the rounds of code and review', () => {
    expect(gateDecision(agent('coder'), { planApproved: true, coderRuns: 2 }, values)).toEqual({ deny: expect.stringContaining('ran 2 times') });
    expect(gateDecision(agent('coder'), { planApproved: true, coderRuns: 2 }, { ...values, 'limits.reviewRounds': 3 }))
      .toEqual({ pass: true, coderRun: true });
  });

  it('lets the other agents start at any time, and counts no coder run', () => {
    for (const name of ['sanitizer', 'planner', 'reviewer']) expect(gateDecision(agent(name), open, values)).toEqual({ pass: true, coderRun: false });
  });

  it('stops other agents, and an Agent call with no agent', () => {
    expect(gateDecision(agent('general-purpose'), approved, values)).toEqual({ deny: expect.stringContaining('sanitizer, planner, coder, reviewer') });
    expect(gateDecision({ tool: 'Agent', inAgent: false }, approved, values)).toHaveProperty('deny');
    expect(gateDecision({ tool: 'Task', agent: 'coder', inAgent: false }, open, values)).toHaveProperty('deny');
  });

  it('stops the loop agent from changing files or running commands, but not its agents', () => {
    for (const tool of ['Bash', 'Edit', 'Write', 'NotebookEdit', 'Monitor']) {
      expect(gateDecision({ tool, inAgent: false }, approved, values), tool).toHaveProperty('deny');
      expect(gateDecision({ tool, inAgent: true }, approved, values), tool).toEqual({ pass: true, coderRun: false });
    }
    expect(gateDecision({ tool: 'Read', inAgent: false }, open, values)).toEqual({ pass: true, coderRun: false });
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
