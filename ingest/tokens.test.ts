import { describe, expect, it } from 'vitest';
import { sessionTotalTokensSql, tokenUsageTotal } from './tokens';

describe('tokenUsageTotal', () => {
  it('uses the provider total when given, also when it is 0', () => {
    expect(tokenUsageTotal({ inputTokens: 5, outputTokens: 5, totalTokens: 42 })).toBe(42);
    expect(tokenUsageTotal({ inputTokens: 5, outputTokens: 5, totalTokens: 0 })).toBe(0);
  });

  it('sums every channel when no total is given', () => {
    expect(tokenUsageTotal({
      inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4, reasoningTokens: 5,
    })).toBe(15);
  });
});

describe('sessionTotalTokensSql', () => {
  it('prefixes every column with the alias', () => {
    const sql = sessionTotalTokensSql('s');
    expect(sql).toBe(
      'CASE WHEN COALESCE(s.total_tokens, 0) > 0 THEN s.total_tokens ELSE '
      + 'COALESCE(s.total_input_tokens, 0) + COALESCE(s.total_output_tokens, 0) + COALESCE(s.total_cache_read_tokens, 0) '
      + '+ COALESCE(s.total_cache_write_tokens, 0) + COALESCE(s.total_reasoning_tokens, 0) END'
    );
  });

  it('uses bare column names without an alias', () => {
    expect(sessionTotalTokensSql()).toContain('COALESCE(total_tokens, 0) > 0 THEN total_tokens');
  });
});
