/**
 * Run argument tests
 *
 * WHY: these arguments decide what the work agent may do with no one
 * watching. git push must always be denied, and the work agent must keep the
 * profile's own rules and model.
 */

import { describe, expect, it } from 'vitest';
import { ALWAYS_DENIED, agentPrompt, settingText, workAgentArgs } from './run-args.js';

const SESSION = '11111111-2222-4333-8444-555555555555';

/** The arguments after a flag, up to the next flag. */
function after(args: string[], flag: string): string[] {
  const start = args.indexOf(flag);
  if (start < 0) return [];
  const end = args.findIndex((each, index) => index > start && each.startsWith('--'));
  return args.slice(start + 1, end < 0 ? undefined : end);
}

describe('workAgentArgs', () => {
  it('runs headless with its schema and session, and denies only git push', () => {
    const args = workAgentArgs(SESSION);
    expect(args[0]).toBe('-p');
    expect(after(args, '--output-format')).toEqual(['json']);
    expect(JSON.parse(after(args, '--json-schema')[0])).toHaveProperty('properties.items');
    expect(after(args, '--session-id')).toEqual([SESSION]);
    expect(after(args, '--disallowedTools')).toEqual(ALWAYS_DENIED);
    for (const flag of ['--permission-mode', '--model', '--append-system-prompt', '--allowedTools']) expect(args).not.toContain(flag);
  });
});

describe('settingText', () => {
  it('gives the value as text, and an empty text for a missing value', () => {
    expect(settingText({ a: 3, b: true }, 'a')).toBe('3');
    expect(settingText({ a: 3, b: true }, 'b')).toBe('true');
    expect(settingText({}, 'c')).toBe('');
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

  it('has no empty first line when the first text is empty', () => {
    expect(agentPrompt('', [{ heading: 'Work item', text: 'x' }])).toBe('## Work item\n\nx');
  });
});
