/**
 * Token Totals
 *
 * WHAT: the two rules that give a total token count, one for a message's
 * token usage and one for a stored session row.
 *
 * WHY one module: the parser, sync and the API each summed the channels in
 * their own copy. A copy that drifts makes the session list, the overview
 * and the daily rollups disagree.
 *
 * @module ingest/tokens
 */

import type { TokenUsage } from '@/types/trace';

/**
 * Total tokens of one message's usage.
 *
 * WHAT: the provider's own total when it gave one (also when it is 0), else
 * the sum of input, output, cache read, cache write and reasoning tokens.
 *
 * @param usage - Token usage of one message or event
 */
export function tokenUsageTotal(usage: TokenUsage): number {
  return usage.totalTokens
    ?? usage.inputTokens
      + usage.outputTokens
      + (usage.cacheReadTokens ?? 0)
      + (usage.cacheWriteTokens ?? 0)
      + (usage.reasoningTokens ?? 0);
}

/**
 * SQL expression for the total tokens of a `sessions` row.
 *
 * WHAT: `total_tokens` when it is above 0, else the sum of the channel
 * columns. WHY above 0: older rows have total_tokens 0 with filled channels.
 *
 * @param alias - Table alias of the sessions table, if any (for example 's')
 */
export function sessionTotalTokensSql(alias?: string): string {
  const col = (name: string) => (alias ? `${alias}.${name}` : name);
  const channelTotal = ['total_input_tokens', 'total_output_tokens', 'total_cache_read_tokens', 'total_cache_write_tokens', 'total_reasoning_tokens']
    .map((name) => `COALESCE(${col(name)}, 0)`)
    .join(' + ');
  return `CASE WHEN COALESCE(${col('total_tokens')}, 0) > 0 THEN ${col('total_tokens')} ELSE ${channelTotal} END`;
}
