import { describe, expect, it } from 'vitest';
import { shortLine } from './text';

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
