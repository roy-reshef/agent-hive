import { describe, expect, it } from 'vitest';
import type { TraceMessage } from '@/types/trace';
import { claudeSessionName } from './session-name';

/** A minimal message of the given role and text. */
function message(role: TraceMessage['role'], content: string, ordinal = 0): TraceMessage {
  return { id: `m${ordinal}`, ordinal, role, content, sourceMetadata: { sourceFile: 'f.jsonl' } } as TraceMessage;
}

describe('claudeSessionName', () => {
  it('names the session after the first line of the first user prompt', () => {
    expect(claudeSessionName([
      message('assistant', 'Hello', 0),
      message('user', '\n  Fix the login bug\nmore detail', 1),
    ])).toBe('Fix the login bug');
  });

  it('uses the args of a slash command', () => {
    expect(claudeSessionName([
      message('user', '<command-name>/review</command-name><command-args> the auth module </command-args>'),
    ])).toBe('the auth module');
  });

  it('skips a slash command without args and Claude Code metadata messages', () => {
    expect(claudeSessionName([
      message('user', '<command-name>/model</command-name>', 0),
      message('user', '<local-command-caveat>Caveat: ...</local-command-caveat>', 1),
      message('user', 'Base directory for this skill: /x', 2),
      message('user', 'Real prompt', 3),
    ])).toBe('Real prompt');
  });

  it('cuts a long line to 80 characters', () => {
    const name = claudeSessionName([message('user', 'a'.repeat(200))]);
    expect(name).toHaveLength(80);
    expect(name.endsWith('...')).toBe(true);
  });

  it('gives an empty name when no user message names the session', () => {
    expect(claudeSessionName([message('assistant', 'Hi'), message('user', '   ')])).toBe('');
  });
});
