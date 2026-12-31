/**
 * Gate tests
 *
 * WHY: the gate is what makes the loop agent wait for you and keeps its loops
 * finite. The plan goes to the plan critic before the plan file. The coder
 * must not start before the plan is written, approved and its worktrees are
 * made, nor again before its work was checked. The code critic starts only
 * after the coder, within its rounds, and after the checks. The loop agent
 * must not change files or resume an agent, except to write the plan file and
 * the lessons file, which AgentHive must read. Calls inside an agent must pass.
 */

import { describe, expect, it } from 'vitest';
import {
  checksDecision,
  gateAnswer,
  gateDecision,
  isPlanWrite,
  parseGateCall,
  type GateCall,
  type GateItem,
} from './gate.js';
import { parseLessons } from './lessons.js';
import { readPlan } from './plan-repos.js';
import { automationValues } from './settings.js';

const values = automationValues(new Map());
const FOLDER = '/w/.agenthive-worktrees/RES-1';
const PLAN_FILE = `${FOLDER}/plan.md`;
const LESSONS_FILE = `${FOLDER}/lessons.md`;
const item = (over: Partial<GateItem> = {}): GateItem => ({
  planFile: PLAN_FILE, lessonsFile: LESSONS_FILE, planWritten: true, planApproved: true, reposReady: true, coderRuns: 0,
  planCriticRuns: 1, codeCriticRuns: 0, checkFails: 0, coderUnchecked: false, ...over,
});
const readers = { plan: (text: string) => readPlan(text, ['app']), lessons: parseLessons };
const decide = (call: GateCall, over: Partial<GateItem> = {}, settings = values) => gateDecision(call, item(over), settings, readers);
const agent = (name: string): GateCall => ({ tool: 'Agent', agent: name, inAgent: false });
const write = (filePath: string, content: string): GateCall => ({ tool: 'Write', inAgent: false, filePath, content });
const writePlan = (content: string) => write(PLAN_FILE, content);
const notPlanned = { planWritten: false, planApproved: false, reposReady: false };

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
  it('is a Write of the loop agent to the given file only', () => {
    expect(isPlanWrite(writePlan('x'), PLAN_FILE)).toBe(true);
    expect(isPlanWrite({ ...writePlan('x'), filePath: `${FOLDER}/app/../plan.md` }, PLAN_FILE)).toBe(true);
    expect(isPlanWrite({ ...writePlan('x'), filePath: `${FOLDER}/app/plan.md` }, PLAN_FILE)).toBe(false);
    expect(isPlanWrite({ ...writePlan('x'), tool: 'Edit' }, PLAN_FILE)).toBe(false);
    expect(isPlanWrite({ ...writePlan('x'), inAgent: true }, PLAN_FILE)).toBe(false);
  });
});

describe('gateDecision: the plan', () => {
  it('lets the loop agent write the plan file after the plan critic, and gives its repositories, checks and questions', () => {
    const text = '# Plan\n## Open questions\n1. Which color? Recommendation: blue\n## Repositories\n- app\n## Checks\n- app: make check\n';
    expect(decide(writePlan(text), { planWritten: false, planApproved: false })).toEqual({
      pass: true,
      plan: { repos: [{ path: 'app', kind: 'existing', url: '' }], checks: [{ path: 'app', command: 'make check' }], questions: 1 },
    });
  });

  it('needs the plan critic before the plan file, unless it is off', () => {
    const text = '## Repositories\n- app';
    expect(decide(writePlan(text), { ...notPlanned, planCriticRuns: 0 })).toEqual({ deny: expect.stringContaining('plan-critic first') });
    expect(decide(writePlan(text), { ...notPlanned, planCriticRuns: 0 }, { ...values, 'limits.planCriticRounds': 0 })).toHaveProperty('pass');
  });

  it('refuses a plan whose lists are missing or wrong, with the reason', () => {
    expect(decide(writePlan('# Plan'), notPlanned)).toEqual({ deny: expect.stringContaining('no "Repositories" section') });
    expect(decide(writePlan('## Repositories\n- web'), notPlanned)).toEqual({ deny: expect.stringContaining('web is not a repository in the work folder') });
    expect(decide(writePlan('## Repositories\n- app\n## Checks\n- web: make'), notPlanned))
      .toEqual({ deny: expect.stringContaining('not in the Repositories list') });
  });

  it('refuses a new plan after the approval', () => {
    expect(decide(writePlan('## Repositories\n- app'))).toEqual({ deny: expect.stringContaining('The plan is approved') });
  });

  it('counts the plan critic up to its rounds, and refuses it when it is off', () => {
    expect(decide(agent('plan-critic'), { ...notPlanned, planCriticRuns: 1 })).toEqual({ pass: true, counts: 'planCritic' });
    expect(decide(agent('plan-critic'), { planCriticRuns: 2 })).toEqual({ deny: expect.stringContaining('ran 2 times') });
    expect(decide(agent('plan-critic'), {}, { ...values, 'limits.planCriticRounds': 0 })).toEqual({ deny: expect.stringContaining('is off') });
  });
});

describe('gateDecision: the coder', () => {
  it('stops the coder until the plan is written, approved and its worktrees are made', () => {
    expect(decide(agent('coder'), notPlanned)).toEqual({ deny: expect.stringContaining(PLAN_FILE) });
    expect(decide(agent('coder'), { planApproved: false, reposReady: false })).toEqual({ deny: expect.stringContaining('not approved') });
    expect(decide(agent('coder'), { reposReady: false })).toEqual({ deny: expect.stringContaining('making the worktrees') });
    expect(decide(agent('coder'))).toEqual({ pass: true, counts: 'coder' });
  });

  it('runs the coder again only after AgentHive checked its work', () => {
    expect(decide(agent('coder'), { coderRuns: 1, coderUnchecked: true })).toEqual({ deny: expect.stringContaining('Call the code-critic') });
    expect(decide(agent('coder'), { coderRuns: 1 })).toEqual({ pass: true, counts: 'coder' });
  });

  it('stops the coder after the check fix tries, until you raise the limit', () => {
    expect(decide(agent('coder'), { coderRuns: 3, checkFails: 3 })).toEqual({ deny: expect.stringContaining('failed 3 times in a row') });
    expect(decide(agent('coder'), { coderRuns: 3, checkFails: 3 }, { ...values, 'limits.checkFixTries': 4 })).toEqual({ pass: true, counts: 'coder' });
  });
});

describe('gateDecision: the code critic', () => {
  it('starts only after the coder, and asks AgentHive to run the checks first', () => {
    expect(decide(agent('code-critic'))).toEqual({ deny: expect.stringContaining('coder first') });
    expect(decide(agent('code-critic'), { coderRuns: 1, coderUnchecked: true })).toEqual({ pass: true, runChecks: true });
  });

  it('runs the checks again at the limit of tries, for code that you fixed yourself', () => {
    expect(decide(agent('code-critic'), { coderRuns: 3, checkFails: 3 })).toEqual({ pass: true, runChecks: true });
  });

  it('stops after its rounds', () => {
    expect(decide(agent('code-critic'), { coderRuns: 3, codeCriticRuns: 3 })).toEqual({ deny: expect.stringContaining('ran 3 times') });
  });
});

describe('gateDecision: other calls', () => {
  it('lets the sanitizer and the planner start at any time', () => {
    for (const name of ['sanitizer', 'planner']) expect(decide(agent(name), notPlanned)).toEqual({ pass: true });
  });

  it('stops other agents, an Agent call with no agent, and a resume', () => {
    expect(decide(agent('general-purpose'))).toEqual({ deny: expect.stringContaining('sanitizer, planner, plan-critic, coder, code-critic') });
    expect(decide({ tool: 'Agent', inAgent: false })).toHaveProperty('deny');
    expect(decide({ tool: 'Task', agent: 'coder', inAgent: false }, { planApproved: false })).toHaveProperty('deny');
    expect(decide({ tool: 'SendMessage', inAgent: false })).toEqual({ deny: expect.stringContaining('Do not resume') });
  });

  it('takes the rules of the lessons file, or refuses it with the format', () => {
    expect(decide(write(LESSONS_FILE, '## Lessons\n- coder: Run the tests before you commit.'))).toEqual({
      pass: true, lessons: [{ agent: 'coder', rule: 'Run the tests before you commit.' }],
    });
    expect(decide(write(LESSONS_FILE, 'be nicer'))).toEqual({ deny: expect.stringContaining('## Lessons') });
  });

  it('stops the loop agent from changing other files or running commands, but not its agents', () => {
    for (const tool of ['Bash', 'Edit', 'Write', 'NotebookEdit', 'Monitor']) {
      expect(decide({ tool, inAgent: false, filePath: '/w/x.md' }), tool).toHaveProperty('deny');
      expect(decide({ tool, inAgent: true, filePath: PLAN_FILE }), tool).toEqual({ pass: true });
    }
    expect(decide({ tool: 'Read', inAgent: false })).toEqual({ pass: true });
  });
});

describe('checksDecision', () => {
  it('counts a code critic round when the checks pass', () => {
    expect(checksDecision({ ok: true, report: '' }, 0, values)).toEqual({ pass: true, counts: 'codeCritic' });
  });

  it('gives a failure to the loop agent for the coder, and at the limit tells it to ask you', () => {
    const failed = checksDecision({ ok: false, report: '### app: make check (exit 2)\n\nFAIL x' }, 1, values);
    expect(failed).toEqual({ deny: expect.stringContaining('Try 1 of 3') });
    expect(failed).toEqual({ deny: expect.stringContaining('FAIL x') });
    expect(checksDecision({ ok: false, report: 'x' }, 3, values)).toEqual({ deny: expect.stringContaining('Tell the user what still fails') });
  });
});

describe('gateAnswer', () => {
  it('gives no decision for a pass, and a deny with its reason', () => {
    expect(gateAnswer({ pass: true, counts: 'coder' })).toEqual({});
    expect(gateAnswer({ deny: 'No.' })).toEqual({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'No.' },
    });
  });
});
