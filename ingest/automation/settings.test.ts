/**
 * Automation settings list tests
 *
 * WHY: AgentHive passes these values to claude. Each key must be
 * unique, each default must pass its own check, a bad value must be refused,
 * and a stored value that is no longer valid must show the default.
 */

import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_SETTINGS,
  PROMPT_MAX_CHARS,
  automationSettingDef,
  automationSettingViews,
  automationValues,
  parseAutomationValue,
  toolRules,
} from './settings.js';

const def = (key: string) => automationSettingDef(key)!;

describe('AUTOMATION_SETTINGS', () => {
  it('has unique keys, and each default passes its own check', () => {
    const keys = AUTOMATION_SETTINGS.map((each) => each.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const each of AUTOMATION_SETTINGS) {
      expect(parseAutomationValue(each, each.default), each.key).toEqual({ value: each.default });
    }
  });

  it('has the model, tools, turn limit, prompt and learned rules of every agent of an item, and no mode or tool rules of its own', () => {
    for (const stage of ['sanitize', 'plan', 'code', 'critic']) {
      for (const field of ['model', 'tools', 'maxTurns', 'prompt', 'learnedRules']) {
        expect(automationSettingDef(`${stage}.${field}`), `${stage}.${field}`).toBeDefined();
      }
      for (const field of ['permissionMode', 'allowedTools', 'disallowedTools', 'costCap', 'maxBudgetUsd']) {
        expect(automationSettingDef(`${stage}.${field}`), `${stage}.${field}`).toBeUndefined();
      }
    }
    for (const field of ['model', 'permissionMode', 'allowedTools', 'disallowedTools', 'prompt', 'learnedRules']) {
      expect(automationSettingDef(`loop.${field}`), field).toBeDefined();
    }
    for (const key of ['critic.planCriteria', 'critic.codeCriteria']) expect(def(key).default, key).not.toBe('');
  });

  it('has a limit for each loop of an item, and no plan critic at 0', () => {
    expect(def('limits.planCriticRounds')).toMatchObject({ default: 2, min: 0 });
    expect(def('limits.checkFixTries')).toMatchObject({ default: 3, min: 1 });
    expect(def('limits.codeCriticRounds')).toMatchObject({ default: 3, min: 1 });
    expect(def('limits.learnedRules')).toMatchObject({ default: 20 });
    expect(def('checks.timeoutMinutes')).toMatchObject({ default: 10, max: 30 });
    expect(automationSettingDef('limits.reviewRounds')).toBeUndefined();
  });

  it('starts with automation off, an empty work prompt, the plan approval on and the coder with every tool', () => {
    expect(def('enabled').default).toBe(false);
    expect(def('work.prompt').default).toBe('');
    expect(def('approvals.afterPlan').default).toBe(true);
    expect(def('code.tools').default).toBe('');
    expect(toolRules(String(def('plan.tools').default))).not.toContain('Bash');
  });

  it('shows the settings of the whole factory first, then each agent in run order with its prompt and its learned rules last', () => {
    const firstAgent = AUTOMATION_SETTINGS.findIndex((each) => each.agent);
    expect(AUTOMATION_SETTINGS.slice(firstAgent).every((each) => each.agent)).toBe(true);
    const agents = AUTOMATION_SETTINGS.slice(firstAgent);
    expect([...new Set(agents.map((each) => each.group))]).toEqual(['Work agent', 'Loop agent', 'Directives', 'Sanitizer', 'Planner', 'Coder', 'Critic']);
    const keysOf = (group: string) => agents.filter((each) => each.group === group).map((each) => each.key);
    expect(keysOf('Work agent')).toEqual(['work.intervalMinutes', 'work.prompt']);
    for (const stage of ['loop', 'sanitize', 'plan', 'code', 'critic']) {
      const group = automationSettingDef(`${stage}.prompt`)!.group;
      expect(keysOf(group).at(-1), stage).toBe(`${stage}.learnedRules`);
      expect(keysOf(group).indexOf(`${stage}.prompt`), stage).toBe(stage === 'critic' ? keysOf(group).length - 4 : keysOf(group).length - 2);
      expect(keysOf(group).every((key) => key.startsWith(`${stage}.`)), stage).toBe(true);
    }
  });

  it('makes each setting inactive only on a valid value of a setting that exists', () => {
    const rules = AUTOMATION_SETTINGS.filter((each) => each.inactiveWhen);
    expect(rules.map((each) => each.key)).toEqual(['loop.allowedTools']);
    for (const each of rules) {
      const rule = each.inactiveWhen!;
      expect(parseAutomationValue(def(rule.key), rule.value), each.key).toEqual({ value: rule.value });
    }
  });

  it('offers bypassPermissions with a warning but not plan mode, and denies the secrets by default', () => {
    expect(def('loop.permissionMode').choices).toContain('bypassPermissions');
    expect(def('loop.permissionMode').choices).not.toContain('plan');
    expect(def('loop.permissionMode').warnings?.bypassPermissions).toMatch(/no check/);
    expect(toolRules(String(def('loop.disallowedTools').default)))
      .toEqual(['Read(~/.claude/**)', 'Read(~/.ssh/**)', 'Edit(~/.claude/**)', 'Edit(~/.ssh/**)']);
  });
});

describe('parseAutomationValue', () => {
  it('takes a switch, a number in range and a listed choice', () => {
    expect(parseAutomationValue(def('paused'), true)).toEqual({ value: true });
    expect(parseAutomationValue(def('limits.pipelines'), 3)).toEqual({ value: 3 });
    expect(parseAutomationValue(def('plan.maxTurns'), 25)).toEqual({ value: 25 });
    expect(parseAutomationValue(def('plan.model'), 'haiku')).toEqual({ value: 'haiku' });
    expect(parseAutomationValue(def('plan.model'), '')).toEqual({ value: '' });
    expect(parseAutomationValue(def('loop.permissionMode'), 'bypassPermissions')).toEqual({ value: 'bypassPermissions' });
  });

  it('refuses a wrong type, a number out of range or not whole, and an unknown choice', () => {
    expect(parseAutomationValue(def('paused'), 'yes')).toHaveProperty('error');
    expect(parseAutomationValue(def('limits.pipelines'), 0)).toEqual({ error: 'Enter a number from 1 to 10' });
    expect(parseAutomationValue(def('limits.pipelines'), 1.5)).toEqual({ error: 'Enter a whole number' });
    expect(parseAutomationValue(def('limits.pipelines'), Number.NaN)).toEqual({ error: 'Enter a number' });
    expect(parseAutomationValue(def('loop.permissionMode'), 'yolo')).toHaveProperty('error');
    expect(parseAutomationValue(def('loop.permissionMode'), 'plan')).toHaveProperty('error');
  });

  it('keeps a prompt as it is, up to its length limit', () => {
    expect(parseAutomationValue(def('work.prompt'), '  Look at board X  ')).toEqual({ value: '  Look at board X  ' });
    expect(parseAutomationValue(def('work.prompt'), 'x'.repeat(PROMPT_MAX_CHARS + 1))).toHaveProperty('error');
  });

  it('keeps one tool rule on each line, and refuses a line that is not a rule', () => {
    expect(parseAutomationValue(def('loop.allowedTools'), ' Read \n\n Bash(git log:*)\nmcp__linear__get_issue '))
      .toEqual({ value: 'Read\nBash(git log:*)\nmcp__linear__get_issue' });
    expect(parseAutomationValue(def('loop.allowedTools'), 'Read Grep')).toEqual({ error: 'Not a tool rule: Read Grep' });
    expect(parseAutomationValue(def('loop.disallowedTools'), '--dangerously-skip-permissions')).toHaveProperty('error');
    expect(parseAutomationValue(def('loop.allowedTools'), '')).toEqual({ value: '' });
  });

  it('takes only tool names in the tools of an agent, because a rule there does not limit it', () => {
    expect(parseAutomationValue(def('plan.tools'), 'Read\nmcp__linear__get_issue')).toEqual({ value: 'Read\nmcp__linear__get_issue' });
    expect(parseAutomationValue(def('plan.tools'), 'Read\nBash(git log:*)')).toEqual({ error: expect.stringContaining('not Bash(git log:*)') });
  });

  it('trims a short text and checks the branch name and the folder', () => {
    expect(parseAutomationValue(def('git.branchPattern'), ' agent/{item} ')).toEqual({ value: 'agent/{item}' });
    expect(parseAutomationValue(def('git.branchPattern'), 'agent/x')).toEqual({ error: 'The branch name needs {item}' });
    expect(parseAutomationValue(def('git.branchPattern'), 'a b/{item}')).toHaveProperty('error');
    expect(parseAutomationValue(def('git.worktreeRoot'), '/tmp/wt')).toEqual({ value: '/tmp/wt' });
    expect(parseAutomationValue(def('git.worktreeRoot'), '{work}/wt')).toEqual({ value: '{work}/wt' });
    expect(parseAutomationValue(def('git.worktreeRoot'), '{parent}/wt')).toHaveProperty('error');
    expect(parseAutomationValue(def('git.worktreeRoot'), 'wt')).toHaveProperty('error');
    expect(parseAutomationValue(def('git.workFolder'), '~/work')).toEqual({ value: '~/work' });
    expect(parseAutomationValue(def('git.workFolder'), '{work}/x')).toHaveProperty('error');
    expect(parseAutomationValue(def('git.workFolder'), '  ')).toEqual({ value: '' });
    expect(parseAutomationValue(def('git.worktreeRoot'), '  ')).toEqual({ error: 'Enter a value' });
  });
});

describe('toolRules', () => {
  it('gives the non-blank lines, trimmed', () => {
    expect(toolRules(' Read\n\n Bash(git diff:*) \n')).toEqual(['Read', 'Bash(git diff:*)']);
  });
});

describe('automationValues', () => {
  it('gives every setting its stored value or its default', () => {
    const values = automationValues(new Map<string, unknown>([['code.maxTurns', 7]]));
    expect(Object.keys(values)).toHaveLength(AUTOMATION_SETTINGS.length);
    expect(values['code.maxTurns']).toBe(7);
    expect(values['loop.permissionMode']).toBe('acceptEdits');
  });
});

describe('automationSettingViews', () => {
  it('shows a stored value, and the default for a setting with no value or a value that is no longer valid', () => {
    const views = automationSettingViews(new Map<string, unknown>([['limits.pipelines', 4], ['limits.codeCriticRounds', 99]]));
    const value = (key: string) => views.find((view) => view.key === key)?.value;
    expect(value('limits.pipelines')).toBe(4);
    expect(value('limits.codeCriticRounds')).toBe(3);
    expect(value('enabled')).toBe(false);
    expect(views).toHaveLength(AUTOMATION_SETTINGS.length);
    expect(views[0]).not.toHaveProperty('check');
    expect(views.find((view) => view.key === 'limits.pipelines')).not.toHaveProperty('integer');
  });
});
