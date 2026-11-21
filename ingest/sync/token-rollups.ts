/**
 * Daily Token Rollups
 *
 * WHAT: builds and writes the session_token_daily rows (tokens per session,
 * day, model and attribution) from a full parse or from an append delta.
 *
 * WHY: the overview reads tokens per day without scanning every message;
 * the full and the append writer must give the same rows.
 *
 * @module ingest/sync/token-rollups
 */

import Database from 'better-sqlite3';
import type { IncrementalParseDelta, ParseResult, TokenUsageAttribution } from '../parser/types';
import type { TokenUsage } from '@/types/trace';
import { tokenUsageTotal } from '../tokens';
import { cachedStatement } from './rows';
import type { SyncSourceType } from './types';

export function getSessionTokenTotals(parseResult: ParseResult): {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  totalTokens: number;
} {
  const metrics = parseResult.session.metrics;

  if (
    typeof metrics.inputTokens === 'number' ||
    typeof metrics.outputTokens === 'number' ||
    typeof metrics.cacheReadTokens === 'number' ||
    typeof metrics.cacheWriteTokens === 'number' ||
    typeof metrics.reasoningTokens === 'number' ||
    typeof metrics.totalTokens === 'number'
  ) {
    const inputTokens = metrics.inputTokens ?? 0;
    const outputTokens = metrics.outputTokens ?? 0;
    const cacheReadTokens = metrics.cacheReadTokens ?? 0;
    const cacheWriteTokens = metrics.cacheWriteTokens ?? 0;
    const reasoningTokens = metrics.reasoningTokens ?? 0;
    return {
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      reasoningTokens,
      totalTokens: metrics.totalTokens
        ?? inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens + reasoningTokens,
    };
  }

  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let reasoningTokens = 0;
  let totalTokens = 0;
  for (const message of parseResult.messages) {
    const usage = message.tokenUsage;
    if (!usage) continue;

    inputTokens += usage.inputTokens;
    outputTokens += usage.outputTokens;
    cacheReadTokens += usage.cacheReadTokens ?? 0;
    cacheWriteTokens += usage.cacheWriteTokens ?? 0;
    reasoningTokens += usage.reasoningTokens ?? 0;
    totalTokens += tokenUsageTotal(usage);
  }

  if (
    inputTokens === 0 &&
    outputTokens === 0 &&
    cacheReadTokens === 0 &&
    cacheWriteTokens === 0 &&
    reasoningTokens === 0 &&
    totalTokens === 0
  ) {
    return {
      inputTokens: 0,
      outputTokens: metrics.totalTokens ?? 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      totalTokens: metrics.totalTokens ?? 0,
    };
  }

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    totalTokens,
  };
}

export interface DailyTokenRollupRow {
  sessionId: string;
  source: SyncSourceType;
  project: string;
  usageDate: string;
  /** The messages' model; '' when unknown (token events, session totals). */
  model: string;
  attribution: TokenUsageAttribution;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

type TokenTotals = Omit<DailyTokenRollupRow, 'sessionId' | 'source' | 'project' | 'usageDate' | 'model' | 'attribution'>;

export function normalizeTokenUsage(usage: TokenUsage): TokenTotals {
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens ?? 0,
    cacheWriteTokens: usage.cacheWriteTokens ?? 0,
    reasoningTokens: usage.reasoningTokens ?? 0,
    totalTokens: tokenUsageTotal(usage),
  };
}

function hasTokenTotals(totals: TokenTotals): boolean {
  return totals.inputTokens > 0
    || totals.outputTokens > 0
    || totals.cacheReadTokens > 0
    || totals.cacheWriteTokens > 0
    || totals.reasoningTokens > 0
    || totals.totalTokens > 0;
}

function sumDailyTokenRows(rows: DailyTokenRollupRow[]): TokenTotals {
  return rows.reduce<TokenTotals>(
    (sum, row) => ({
      inputTokens: sum.inputTokens + row.inputTokens,
      outputTokens: sum.outputTokens + row.outputTokens,
      cacheReadTokens: sum.cacheReadTokens + row.cacheReadTokens,
      cacheWriteTokens: sum.cacheWriteTokens + row.cacheWriteTokens,
      reasoningTokens: sum.reasoningTokens + row.reasoningTokens,
      totalTokens: sum.totalTokens + row.totalTokens,
    }),
    {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      reasoningTokens: 0,
      totalTokens: 0,
    }
  );
}

function subtractTokenTotals(current: TokenTotals, previous: TokenTotals): TokenTotals {
  return {
    inputTokens: Math.max(0, current.inputTokens - previous.inputTokens),
    outputTokens: Math.max(0, current.outputTokens - previous.outputTokens),
    cacheReadTokens: Math.max(0, current.cacheReadTokens - previous.cacheReadTokens),
    cacheWriteTokens: Math.max(0, current.cacheWriteTokens - previous.cacheWriteTokens),
    reasoningTokens: Math.max(0, current.reasoningTokens - previous.reasoningTokens),
    totalTokens: Math.max(0, current.totalTokens - previous.totalTokens),
  };
}

function localDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateKeyFromTimestamp(timestamp?: string | null): string | null {
  if (!timestamp) return null;
  const trimmed = timestamp.trim();
  if (!trimmed) return null;

  // Date-only strings carry no time/zone — use verbatim. Passing them through
  // new Date() would parse them as UTC midnight and shift the day backwards in
  // negative-offset timezones.
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;

  const parsed = new Date(trimmed);
  if (!Number.isFinite(parsed.getTime())) return null;
  return localDateKey(parsed);
}

function getSessionTokenFallbackTimestamp(
  session: ParseResult['session'],
  fallbackTimestamp?: string | null
): string | null {
  return session.updatedAt
    || session.endedAt
    || session.startedAt
    || fallbackTimestamp
    || null;
}

function getSessionTokenResidualTimestamp(
  session: ParseResult['session'],
  fallbackTimestamp?: string | null
): string | null {
  return session.startedAt
    || fallbackTimestamp
    || session.updatedAt
    || session.endedAt
    || null;
}

export function addDailyTokenRollup(
  map: Map<string, DailyTokenRollupRow>,
  input: {
    sessionId: string;
    source: SyncSourceType;
    project: string;
    timestamp?: string | null;
    fallbackTimestamp?: string | null;
    /** WHY in the key: a session can switch models, and each model has its own price. */
    model?: string | null;
    attribution: TokenUsageAttribution;
    totals: TokenTotals;
  }
): void {
  if (!hasTokenTotals(input.totals)) return;

  const usageDate = dateKeyFromTimestamp(input.timestamp) ?? dateKeyFromTimestamp(input.fallbackTimestamp);
  if (!usageDate) return;

  const project = input.project || 'default';
  const model = input.model ?? '';
  const key = `${input.sessionId}:${usageDate}:${model}`;
  const existing = map.get(key);
  if (existing) {
    existing.inputTokens += input.totals.inputTokens;
    existing.outputTokens += input.totals.outputTokens;
    existing.cacheReadTokens += input.totals.cacheReadTokens;
    existing.cacheWriteTokens += input.totals.cacheWriteTokens;
    existing.reasoningTokens += input.totals.reasoningTokens;
    existing.totalTokens += input.totals.totalTokens;
    existing.attribution = input.attribution;
    return;
  }

  map.set(key, {
    sessionId: input.sessionId,
    source: input.source,
    project,
    usageDate,
    model,
    attribution: input.attribution,
    inputTokens: input.totals.inputTokens,
    outputTokens: input.totals.outputTokens,
    cacheReadTokens: input.totals.cacheReadTokens,
    cacheWriteTokens: input.totals.cacheWriteTokens,
    reasoningTokens: input.totals.reasoningTokens,
    totalTokens: input.totals.totalTokens,
  });
}

export function buildDailyTokenRowsForParseResult(
  parseResult: ParseResult,
  fallbackTimestamp?: string | null,
  sessionTotals = getSessionTokenTotals(parseResult)
): DailyTokenRollupRow[] {
  const map = new Map<string, DailyTokenRollupRow>();
  const source = parseResult.session.source as SyncSourceType;
  const sessionFallbackTimestamp = getSessionTokenFallbackTimestamp(parseResult.session, fallbackTimestamp);

  if (parseResult.tokenEvents && parseResult.tokenEvents.length > 0) {
    for (const event of parseResult.tokenEvents) {
      addDailyTokenRollup(map, {
        sessionId: parseResult.session.id,
        source,
        project: parseResult.session.project,
        timestamp: event.timestamp,
        fallbackTimestamp: sessionFallbackTimestamp,
        attribution: event.attribution,
        totals: normalizeTokenUsage(event.usage),
      });
    }

    const residualTotals = subtractTokenTotals(sessionTotals, sumDailyTokenRows([...map.values()]));
    addDailyTokenRollup(map, {
      sessionId: parseResult.session.id,
      source,
      project: parseResult.session.project,
      timestamp: getSessionTokenResidualTimestamp(parseResult.session, fallbackTimestamp),
      fallbackTimestamp: sessionFallbackTimestamp,
      attribution: 'session',
      totals: residualTotals,
    });

    return [...map.values()];
  }

  for (const message of parseResult.messages) {
    if (!message.tokenUsage) continue;
    addDailyTokenRollup(map, {
      sessionId: parseResult.session.id,
      source,
      project: parseResult.session.project,
      timestamp: message.timestamp,
      fallbackTimestamp: sessionFallbackTimestamp,
      model: message.model,
      attribution: 'message',
      totals: normalizeTokenUsage(message.tokenUsage),
    });
  }

  if (map.size > 0) return [...map.values()];

  addDailyTokenRollup(map, {
    sessionId: parseResult.session.id,
    source,
    project: parseResult.session.project,
    timestamp: sessionFallbackTimestamp,
    attribution: 'session',
    totals: sessionTotals,
  });

  return [...map.values()];
}

export function buildDailyTokenRowsForDelta(
  delta: IncrementalParseDelta,
  project: string,
  fallbackTimestamp?: string | null
): DailyTokenRollupRow[] {
  const map = new Map<string, DailyTokenRollupRow>();

  if (delta.tokenEvents && delta.tokenEvents.length > 0) {
    for (const event of delta.tokenEvents) {
      addDailyTokenRollup(map, {
        sessionId: delta.sessionId,
        source: delta.sourceType,
        project,
        timestamp: event.timestamp,
        fallbackTimestamp,
        attribution: event.attribution,
        totals: normalizeTokenUsage(event.usage),
      });
    }
    return [...map.values()];
  }

  for (const message of delta.messages) {
    if (!message.tokenUsage) continue;
    addDailyTokenRollup(map, {
      sessionId: delta.sessionId,
      source: delta.sourceType,
      project,
      timestamp: message.timestamp,
      fallbackTimestamp,
      model: message.model,
      attribution: 'message',
      totals: normalizeTokenUsage(message.tokenUsage),
    });
  }

  if (map.size > 0) return [...map.values()];

  const totals: TokenTotals = {
    inputTokens: delta.metricsDelta.totalInputTokens,
    outputTokens: delta.metricsDelta.totalOutputTokens,
    cacheReadTokens: delta.metricsDelta.totalCacheReadTokens ?? 0,
    cacheWriteTokens: delta.metricsDelta.totalCacheWriteTokens ?? 0,
    reasoningTokens: delta.metricsDelta.totalReasoningTokens ?? 0,
    totalTokens: delta.metricsDelta.totalTokens
      ?? delta.metricsDelta.totalInputTokens
        + delta.metricsDelta.totalOutputTokens
        + (delta.metricsDelta.totalCacheReadTokens ?? 0)
        + (delta.metricsDelta.totalCacheWriteTokens ?? 0)
        + (delta.metricsDelta.totalReasoningTokens ?? 0),
  };
  addDailyTokenRollup(map, {
    sessionId: delta.sessionId,
    source: delta.sourceType,
    project,
    timestamp: delta.sessionPatch.updatedAt
      || delta.sessionPatch.endedAt
      || delta.sessionPatch.startedAt
      || fallbackTimestamp,
    attribution: 'session',
    totals,
  });

  return [...map.values()];
}

export function insertDailyTokenRows(database: Database.Database, rows: DailyTokenRollupRow[]): void {
  if (rows.length === 0) return;

  const insert = cachedStatement(database, `
    INSERT INTO session_token_daily (
      session_id,
      source,
      project,
      usage_date,
      model,
      attribution,
      input_tokens,
      output_tokens,
      cache_read_tokens,
      cache_write_tokens,
      reasoning_tokens,
      total_tokens
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id, usage_date, model) DO UPDATE SET
      source = excluded.source,
      project = excluded.project,
      attribution = excluded.attribution,
      input_tokens = excluded.input_tokens,
      output_tokens = excluded.output_tokens,
      cache_read_tokens = excluded.cache_read_tokens,
      cache_write_tokens = excluded.cache_write_tokens,
      reasoning_tokens = excluded.reasoning_tokens,
      total_tokens = excluded.total_tokens
  `);

  for (const row of rows) {
    insert.run(
      row.sessionId,
      row.source,
      row.project,
      row.usageDate,
      row.model,
      row.attribution,
      row.inputTokens,
      row.outputTokens,
      row.cacheReadTokens,
      row.cacheWriteTokens,
      row.reasoningTokens,
      row.totalTokens
    );
  }
}

export function addDailyTokenRows(database: Database.Database, rows: DailyTokenRollupRow[]): void {
  if (rows.length === 0) return;

  const upsert = cachedStatement(database, `
    INSERT INTO session_token_daily (
      session_id,
      source,
      project,
      usage_date,
      model,
      attribution,
      input_tokens,
      output_tokens,
      cache_read_tokens,
      cache_write_tokens,
      reasoning_tokens,
      total_tokens
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(session_id, usage_date, model) DO UPDATE SET
      source = excluded.source,
      project = excluded.project,
      attribution = excluded.attribution,
      input_tokens = session_token_daily.input_tokens + excluded.input_tokens,
      output_tokens = session_token_daily.output_tokens + excluded.output_tokens,
      cache_read_tokens = session_token_daily.cache_read_tokens + excluded.cache_read_tokens,
      cache_write_tokens = session_token_daily.cache_write_tokens + excluded.cache_write_tokens,
      reasoning_tokens = session_token_daily.reasoning_tokens + excluded.reasoning_tokens,
      total_tokens = session_token_daily.total_tokens + excluded.total_tokens
  `);

  for (const row of rows) {
    upsert.run(
      row.sessionId,
      row.source,
      row.project,
      row.usageDate,
      row.model,
      row.attribution,
      row.inputTokens,
      row.outputTokens,
      row.cacheReadTokens,
      row.cacheWriteTokens,
      row.reasoningTokens,
      row.totalTokens
    );
  }
}
