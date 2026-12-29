import { describe, expect, it } from 'vitest';
import { lastSentences, shortLine } from './text';

describe('shortLine', () => {
  it('keeps the first non-empty line, trimmed', () => {
    expect(shortLine('\n   \n  npm test  \nnext line')).toBe('npm test');
  });

  it('cuts a long line to 60 characters', () => {
    const line = shortLine('x'.repeat(100));
    expect(line).toHaveLength(60);
    expect(line.endsWith('...')).toBe(true);
  });

  it('gives an empty string for blank text', () => {
    expect(shortLine('  \n ')).toBe('');
  });
});

describe('lastSentences', () => {
  it('keeps the last sentences of a plain reply', () => {
    expect(lastSentences('First. Second! Third? Fourth.', 3, 400)).toBe('Second! Third? Fourth.');
    expect(lastSentences('Only one sentence', 3, 400)).toBe('Only one sentence');
  });

  it('drops tables, code and rules, strips the Markdown marks and keeps the line breaks', () => {
    const reply = [
      '## Result', '', '| a | b |', '| --- | --- |', '| 1 | 2 |', '', '```js', 'code()', '```',
      '- **Done**: the `tests` pass.', '---', '', 'See [the doc](https://example.com). Want me to push?',
    ].join('\n');
    expect(lastSentences(reply, 3, 400)).toBe('Done: the tests pass.\nSee the doc. Want me to push?');
  });

  it('keeps the end of a long text, from a word start, after "..."', () => {
    const text = `${'word '.repeat(200)}end.`;
    const result = lastSentences(text, 3, 100);
    expect(result.length).toBeLessThanOrEqual(100);
    expect(result.startsWith('...word ')).toBe(true);
    expect(result.endsWith('word end.')).toBe(true);
  });

  it('gives nothing for a reply with no text to show', () => {
    expect(lastSentences('', 3, 400)).toBe('');
    expect(lastSentences('```\nonly code\n```', 3, 400)).toBe('');
    expect(lastSentences('```\ncode that never closes', 3, 400)).toBe('');
  });
});
