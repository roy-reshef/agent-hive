/**
 * Automation settings list tests
 *
 * WHY: the stage runner passes these values to claude. Each key must be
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

  it('has the prompt, model, mode, tools and cost cap of every stage', () => {
    for (const stage of ['sanitize', 'plan', 'code', 'review']) {
      for (const field of ['prompt', 'model', 'permissionMode', 'allowedTools', 'disallowedTools', 'costCap', 'maxBudgetUsd']) {
        expect(automationSettingDef(`${stage}.${field}`), `${stage}.${field}`).toBeDefined();
      }
    }
  });

  it('starts with automation off, an empty work prompt and no cost cap', () => {
    expect(def('enabled').default).toBe(false);
    expect(def('work.prompt').default).toBe('');
    for (const stage of ['sanitize', 'plan', 'code', 'review']) expect(def(`${stage}.costCap`).default, stage).toBe(false);
  });

  it('shows the settings of the whole factory first, then each agent in run order with its prompt last', () => {
    const firstAgent = AUTOMATION_SETTINGS.findIndex((each) => each.agent);
    expect(AUTOMATION_SETTINGS.slice(firstAgent).every((each) => each.agent)).toBe(true);
    const agents = AUTOMATION_SETTINGS.slice(firstAgent);
    expect([...new Set(agents.map((each) => each.group))]).toEqual(['Work agent', 'All stages', 'Sanitizer', 'Plan', 'Code', 'Review']);
    const keysOf = (group: string) => agents.filter((each) => each.group === group).map((each) => each.key);
    expect(keysOf('Work agent')).toEqual(['work.intervalMinutes', 'work.prompt']);
    for (const stage of ['sanitize', 'plan', 'code', 'review']) {
      const group = automationSettingDef(`${stage}.prompt`)!.group;
      expect(keysOf(group).at(-1), stage).toBe(`${stage}.prompt`);
      expect(keysOf(group).every((key) => key.startsWith(`${stage}.`)), stage).toBe(true);
    }
  });

  it('warns about plan mode only in the code stage', () => {
    expect(def('code.permissionMode').warnings?.plan).toMatch(/cannot change files/);
    expect(def('plan.permissionMode').warnings?.plan).toBeUndefined();
  });

  it('makes each setting inactive only on a valid value of a setting that exists', () => {
    const rules = AUTOMATION_SETTINGS.filter((each) => each.inactiveWhen);
    expect(rules.map((each) => each.key)).toEqual(expect.arrayContaining(['code.allowedTools', 'code.maxBudgetUsd']));
    for (const each of rules) {
      const rule = each.inactiveWhen!;
      expect(parseAutomationValue(def(rule.key), rule.value), each.key).toEqual({ value: rule.value });
    }
  });

  it('offers bypassPermissions with a warning, and denies the secrets in every stage by default', () => {
    expect(def('code.permissionMode').choices).toContain('bypassPermissions');
    expect(def('code.permissionMode').warnings?.bypassPermissions).toMatch(/no check/);
    for (const stage of ['sanitize', 'plan', 'code', 'review']) {
      const denied = toolRules(String(def(`${stage}.disallowedTools`).default));
      expect(denied, stage).toEqual(expect.arrayContaining(['Read(~/.claude/**)', 'Read(~/.ssh/**)']));
    }
    expect(toolRules(String(def('code.disallowedTools').default))).toEqual(expect.arrayContaining(['Edit(~/.claude/**)', 'Edit(~/.ssh/**)']));
  });
});

describe('parseAutomationValue', () => {
  it('takes a switch, a number in range and a listed choice', () => {
    expect(parseAutomationValue(def('paused'), true)).toEqual({ value: true });
    expect(parseAutomationValue(def('limits.pipelines'), 3)).toEqual({ value: 3 });
    expect(parseAutomationValue(def('plan.maxBudgetUsd'), 2.5)).toEqual({ value: 2.5 });
    expect(parseAutomationValue(def('plan.model'), 'haiku')).toEqual({ value: 'haiku' });
    expect(parseAutomationValue(def('plan.model'), '')).toEqual({ value: '' });
    expect(parseAutomationValue(def('code.permissionMode'), 'bypassPermissions')).toEqual({ value: 'bypassPermissions' });
    expect(parseAutomationValue(def('code.costCap'), true)).toEqual({ value: true });
  });

  it('refuses a wrong type, a number out of range or not whole, and an unknown choice', () => {
    expect(parseAutomationValue(def('paused'), 'yes')).toHaveProperty('error');
    expect(parseAutomationValue(def('limits.pipelines'), 0)).toEqual({ error: 'Enter a number from 1 to 10' });
    expect(parseAutomationValue(def('limits.pipelines'), 1.5)).toEqual({ error: 'Enter a whole number' });
    expect(parseAutomationValue(def('limits.pipelines'), Number.NaN)).toEqual({ error: 'Enter a number' });
    expect(parseAutomationValue(def('code.permissionMode'), 'yolo')).toHaveProperty('error');
  });

  it('keeps a prompt as it is, up to its length limit', () => {
    expect(parseAutomationValue(def('work.prompt'), '  Look at board X  ')).toEqual({ value: '  Look at board X  ' });
    expect(parseAutomationValue(def('work.prompt'), 'x'.repeat(PROMPT_MAX_CHARS + 1))).toHaveProperty('error');
  });

  it('keeps one tool rule on each line, and refuses a line that is not a rule', () => {
    expect(parseAutomationValue(def('plan.allowedTools'), ' Read \n\n Bash(git log:*)\nmcp__linear__get_issue '))
      .toEqual({ value: 'Read\nBash(git log:*)\nmcp__linear__get_issue' });
    expect(parseAutomationValue(def('plan.allowedTools'), 'Read Grep')).toEqual({ error: 'Not a tool rule: Read Grep' });
    expect(parseAutomationValue(def('plan.disallowedTools'), '--dangerously-skip-permissions')).toHaveProperty('error');
    expect(parseAutomationValue(def('plan.allowedTools'), '')).toEqual({ value: '' });
  });

  it('trims a short text and checks the branch name and the folder', () => {
    expect(parseAutomationValue(def('git.branchPattern'), ' agent/{item} ')).toEqual({ value: 'agent/{item}' });
    expect(parseAutomationValue(def('git.branchPattern'), 'agent/x')).toEqual({ error: 'The branch name needs {item}' });
    expect(parseAutomationValue(def('git.branchPattern'), 'a b/{item}')).toHaveProperty('error');
    expect(parseAutomationValue(def('git.worktreeRoot'), '/tmp/wt')).toEqual({ value: '/tmp/wt' });
    expect(parseAutomationValue(def('git.worktreeRoot'), 'wt')).toHaveProperty('error');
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
    const values = automationValues(new Map<string, unknown>([['code.costCap', true]]));
    expect(Object.keys(values)).toHaveLength(AUTOMATION_SETTINGS.length);
    expect(values['code.costCap']).toBe(true);
    expect(values['plan.permissionMode']).toBe('dontAsk');
  });
});

describe('automationSettingViews', () => {
  it('shows a stored value, and the default for a setting with no value or a value that is no longer valid', () => {
    const views = automationSettingViews(new Map<string, unknown>([['limits.pipelines', 4], ['limits.reviewRounds', 99]]));
    const value = (key: string) => views.find((view) => view.key === key)?.value;
    expect(value('limits.pipelines')).toBe(4);
    expect(value('limits.reviewRounds')).toBe(2);
    expect(value('enabled')).toBe(false);
    expect(views).toHaveLength(AUTOMATION_SETTINGS.length);
    expect(views[0]).not.toHaveProperty('check');
    expect(views.find((view) => view.key === 'limits.pipelines')).not.toHaveProperty('integer');
  });
});
