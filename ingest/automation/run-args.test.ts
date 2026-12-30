/**
 * Run argument tests
 *
 * WHY: these arguments decide what an agent may do with no one watching. A
 * stage must get its own mode, tools and cost cap, git push must always be
 * denied, and the work agent must keep the profile's own rules.
 */

import { describe, expect, it } from 'vitest';
import { ALWAYS_DENIED, agentArgs, agentPrompt } from './run-args.js';
import { automationValues } from './settings.js';

const SESSION = '11111111-2222-4333-8444-555555555555';
const defaults = automationValues(new Map());

/** The arguments after a flag, up to the next flag. */
function after(args: string[], flag: string): string[] {
  const start = args.indexOf(flag);
  if (start < 0) return [];
  const end = args.findIndex((each, index) => index > start && each.startsWith('--'));
  return args.slice(start + 1, end < 0 ? undefined : end);
}

describe('agentArgs', () => {
  it('runs a stage headless, with its schema, session, mode, directives and tools', () => {
    const args = agentArgs('plan', defaults, SESSION);
    expect(args[0]).toBe('-p');
    expect(after(args, '--output-format')).toEqual(['json']);
    expect(JSON.parse(after(args, '--json-schema')[0])).toHaveProperty('properties.plan');
    expect(after(args, '--session-id')).toEqual([SESSION]);
    expect(after(args, '--permission-mode')).toEqual(['dontAsk']);
    expect(after(args, '--append-system-prompt')[0]).toMatch(/No one watches this run/);
    expect(after(args, '--allowedTools')).toContain('Bash(git diff:*)');
    expect(after(args, '--disallowedTools')).toEqual(expect.arrayContaining(['Edit', 'Read(~/.ssh/**)', ...ALWAYS_DENIED]));
  });

  it('leaves out the model of the profile, the cost cap when it is off, and empty directives', () => {
    const args = agentArgs('code', { ...defaults, directives: '  ' }, SESSION);
    expect(args).not.toContain('--model');
    expect(args).not.toContain('--max-budget-usd');
    expect(args).not.toContain('--append-system-prompt');
  });

  it('passes the model and the cost cap when they are set', () => {
    const args = agentArgs('code', { ...defaults, 'code.model': 'haiku', 'code.costCap': true, 'code.maxBudgetUsd': 2.5 }, SESSION);
    expect(after(args, '--model')).toEqual(['haiku']);
    expect(after(args, '--max-budget-usd')).toEqual(['2.5']);
  });

  it('gives no allowed tools when the stage allows all tools, and still denies git push', () => {
    const args = agentArgs('review', { ...defaults, 'review.permissionMode': 'bypassPermissions' }, SESSION);
    expect(after(args, '--permission-mode')).toEqual(['bypassPermissions']);
    expect(args).not.toContain('--allowedTools');
    expect(after(args, '--disallowedTools')).toContain('Bash(git push:*)');
  });

  it('gives the work agent only its schema and the git push deny rule', () => {
    const args = agentArgs('work', { ...defaults, 'plan.model': 'haiku' }, SESSION);
    expect(JSON.parse(after(args, '--json-schema')[0])).toHaveProperty('properties.items');
    for (const flag of ['--permission-mode', '--model', '--append-system-prompt', '--allowedTools', '--max-budget-usd']) expect(args).not.toContain(flag);
    expect(after(args, '--disallowedTools')).toEqual(ALWAYS_DENIED);
  });
});

describe('agentPrompt', () => {
  it('puts each part with text under its heading, below the prompt', () => {
    const prompt = agentPrompt(' Plan it. ', [
      { heading: 'Work item', text: 'RES-1: add a button' },
      { heading: 'Review findings', text: '  ' },
    ]);
    expect(prompt).toBe('Plan it.\n\n## Work item\n\nRES-1: add a button');
  });
});
