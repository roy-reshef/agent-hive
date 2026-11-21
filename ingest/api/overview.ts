/**
 * Overview API Routes
 *
 * REST API endpoints for overview aggregates, rankings and timeline.
 * Powers the KPI hero, rankings, timeline, and module availability
 * in the dashboard.
 *
 * @module ingest/api/overview
 */

import { Hono } from 'hono';
import { getDatabase } from '../db/index.js';
import {
  estimateModelCost,
  rollUpCosts,
  type CostRollup,
  type PricingStatus,
  type TokenUsageForPricing,
} from '../pricing/model-pricing.js';
import {
  getCanonicalModelKey,
  getDisplayModelName,
} from '../pricing/normalize-model.js';
import { isTraceSource } from '@/types/trace';
import { profileFilter, UNKNOWN_PROFILE_ERROR, type ProfileFilter } from './profiles.js';
import { activityStartSql, liveThresholdIso, updatedAtExpr } from './sessions.js';
import { clampLimit } from './params.js';

export const overviewRoutes = new Hono();

type IngestDatabase = ReturnType<typeof getDatabase>;
type SqlParam = string | number;

interface SessionCostRow extends TokenUsageForPricing {
  id: string;
  project: string;
  day: string | null;
  model: string | null;
  relationshipType: string | null;
  totalTokens: number;
  source: string;
}

interface DailyTokenRow {
  date: string;
  session_count: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
}

// ============================================================================
// Shared Helpers
// ============================================================================

function getRollupDateCondition(column: string, window: string): string | null {
  // usage_date is a local-day key (see dateKeyFromTimestamp); compare against
  // local 'now' so the window aligns with the user's timezone.
  switch (window) {
    case 'today':
      return `${column} = date('now', 'localtime')`;
    case '7d':
      return `${column} >= date('now', 'localtime', '-6 days')`;
    case '30d':
      return `${column} >= date('now', 'localtime', '-29 days')`;
    default:
      return null;
  }
}

function parseDaysParam(rawDays: string | undefined): number | null {
  const days = Number.parseInt(rawDays || '30', 10);
  if (!Number.isFinite(days) || days < 1 || days > 90) return null;
  return days;
}

/**
 * Daily rollup rows (one per session, day and model) with what pricing needs.
 *
 * WHY the row's own model: a session can switch models, and each model's
 * tokens need that model's price. A row without a model (from the session
 * totals) uses the session's latest real model.
 */
function getDailyTokenCostRows(
  db: IngestDatabase,
  whereClause: string,
  params: SqlParam[],
): SessionCostRow[] {
  const rows = db.prepare(`
    SELECT
      std.session_id AS id,
      s.source,
      std.project,
      std.usage_date AS day,
      s.relationship_type,
      CASE
        WHEN TRIM(std.model) NOT IN ('', '<synthetic>') THEN std.model
        ELSE (
          SELECT m.model
          FROM messages m
          WHERE m.session_id = std.session_id
            AND TRIM(COALESCE(m.model, '')) <> ''
            AND m.model <> '<synthetic>'
          ORDER BY m.ordinal DESC
          LIMIT 1
        )
      END AS model,
      COALESCE(std.input_tokens, 0) AS input_tokens,
      COALESCE(std.output_tokens, 0) AS output_tokens,
      COALESCE(std.cache_read_tokens, 0) AS cache_read_tokens,
      COALESCE(std.cache_write_tokens, 0) AS cache_write_tokens,
      COALESCE(std.reasoning_tokens, 0) AS reasoning_tokens,
      COALESCE(std.total_tokens, 0) AS total_tokens
    FROM session_token_daily std
    JOIN sessions s ON s.id = std.session_id
    ${whereClause}
  `).all(...params) as Array<{
    id: string;
    source: string;
    project: string;
    day: string | null;
    relationship_type: string | null;
    model: string | null;
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cache_write_tokens: number;
    reasoning_tokens: number;
    total_tokens: number;
  }>;

  return rows.map((row) => ({
    id: row.id,
    source: row.source,
    project: row.project,
    day: row.day,
    model: row.model,
    relationshipType: row.relationship_type,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cacheReadTokens: row.cache_read_tokens,
    cacheWriteTokens: row.cache_write_tokens,
    reasoningTokens: row.reasoning_tokens,
    totalTokens: row.total_tokens,
  }));
}

function rollUpSessionCosts(rows: SessionCostRow[]): CostRollup {
  const estimates = rows
    .filter((row) => row.totalTokens > 0)
    .map((row) => estimateModelCost(row.model, row));
  return rollUpCosts(estimates);
}

function emptyDailyTokenRow(date: string): DailyTokenRow {
  return {
    date,
    session_count: 0,
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    reasoning_tokens: 0,
    total_tokens: 0,
  };
}

function fillDailyTokenDateRange(rows: DailyTokenRow[]): DailyTokenRow[] {
  if (rows.length === 0) return [];

  const firstDate = rows[0].date;
  const lastDate = rows[rows.length - 1].date;
  const start = new Date(`${firstDate}T00:00:00.000Z`);
  const end = new Date(`${lastDate}T00:00:00.000Z`);

  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || start > end) {
    return rows;
  }

  const byDate = new Map(rows.map((row) => [row.date, row]));
  const filled: DailyTokenRow[] = [];
  const cursor = new Date(start);

  while (cursor <= end) {
    const date = cursor.toISOString().slice(0, 10);
    filled.push(byDate.get(date) ?? emptyDailyTokenRow(date));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  return filled;
}

// ============================================================================
// GET /api/v1/overview/aggregates
// ============================================================================

overviewRoutes.get('/api/v1/overview/aggregates', (c) => {
  const source = c.req.query('source');
  const window = c.req.query('window') || '7d';

  // Validate source
  if (source && !isTraceSource(source)) {
    return c.json({ error: 'Invalid source parameter' }, 400);
  }

  // Validate window
  const rollupDateCondition = getRollupDateCondition('std.usage_date', window);
  if (!['today', '7d', '30d', 'all'].includes(window)) {
    return c.json({ error: 'Invalid window parameter. Must be "today", "7d", "30d", or "all"' }, 400);
  }

  const profileCond = profileFilter(c.req.query('profile'), 's.id');
  if (profileCond === 'unknown') return c.json(UNKNOWN_PROFILE_ERROR, 400);
  const rollupProfileCond = profileFilter(c.req.query('profile'), 'std.session_id') as ProfileFilter | null;

  const db = getDatabase();

  const rollupConditions: string[] = [];
  const rollupParams: SqlParam[] = [];

  if (source) {
    rollupConditions.push('std.source = ?');
    rollupParams.push(source);
  }

  if (rollupProfileCond) {
    rollupConditions.push(rollupProfileCond.sql);
    rollupParams.push(...rollupProfileCond.params);
  }

  if (rollupDateCondition) {
    rollupConditions.push(rollupDateCondition);
  }

  const rollupWhereClause = rollupConditions.length > 0 ? `WHERE ${rollupConditions.join(' AND ')}` : '';

  // Sessions and turns count activity in the window, like the token totals:
  // a session counts when it has at least one message in the window (also
  // when it started earlier), and turns are your messages sent in the window.
  // Main sessions (the ones you started) and subagents (helpers a session
  // starts, each with its own transcript) are counted apart.
  const isMain = "(s.relationship_type IS NULL OR s.relationship_type = 'root')";
  const activityStart = activityStartSql(window);
  const scope: string[] = [];
  const scopeParams: string[] = [];
  if (source) {
    scope.push('s.source = ?');
    scopeParams.push(source);
  }
  if (profileCond) {
    scope.push(profileCond.sql);
    scopeParams.push(...profileCond.params);
  }
  const result = db.prepare(`
    WITH active AS (
      SELECT m.session_id, SUM(CASE WHEN m.role = 'user' THEN 1 ELSE 0 END) AS turns
      FROM messages m
      ${activityStart ? `WHERE m.timestamp >= ${activityStart}` : ''}
      GROUP BY m.session_id
    )
    SELECT
      COALESCE(SUM(CASE WHEN ${isMain} THEN 1 ELSE 0 END), 0) as session_count,
      COALESCE(SUM(CASE WHEN ${isMain} THEN 0 ELSE 1 END), 0) as subagent_count,
      COUNT(DISTINCT s.project) as project_count,
      COALESCE(SUM(CASE WHEN ${isMain} THEN a.turns ELSE 0 END), 0) as turn_count,
      COALESCE(SUM(CASE WHEN ${isMain} THEN 0 ELSE a.turns END), 0) as subagent_turn_count
    FROM sessions s
    JOIN active a ON a.session_id = s.id
    ${scope.length ? `WHERE ${scope.join(' AND ')}` : ''}
  `).get(...scopeParams) as {
    session_count: number;
    subagent_count: number;
    project_count: number;
    turn_count: number;
    subagent_turn_count: number;
  };

  const tokenResult = db.prepare(`
    SELECT
      COALESCE(SUM(std.input_tokens), 0) as input_tokens,
      COALESCE(SUM(std.output_tokens), 0) as output_tokens,
      COALESCE(SUM(std.cache_read_tokens), 0) as cache_read_tokens,
      COALESCE(SUM(std.cache_write_tokens), 0) as cache_write_tokens,
      COALESCE(SUM(std.reasoning_tokens), 0) as reasoning_tokens,
      COALESCE(SUM(std.total_tokens), 0) as total_tokens
    FROM session_token_daily std
    ${rollupWhereClause}
  `).get(...rollupParams) as {
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cache_write_tokens: number;
    reasoning_tokens: number;
    total_tokens: number;
  };

  const costSummary = rollUpSessionCosts(getDailyTokenCostRows(db, rollupWhereClause, rollupParams));

  // Live now: main sessions with activity in the last LIVE_WINDOW_MS (the
  // sessions list's LIVE rule). Not tied to the window.
  const live = db.prepare(`
    SELECT COUNT(*) as n FROM sessions s
    WHERE ${isMain} AND s.status IN ('active', 'idle') AND ${updatedAtExpr('s')} >= ?
    ${scope.length ? `AND ${scope.join(' AND ')}` : ''}
  `).get(liveThresholdIso(Date.now()), ...scopeParams) as { n: number };

  return c.json({
    liveSessionCount: live.n,
    sessionCount: result.session_count,
    subagentCount: result.subagent_count,
    turnCount: result.turn_count,
    subagentTurnCount: result.subagent_turn_count,
    projectCount: result.project_count,
    inputTokens: tokenResult.input_tokens,
    outputTokens: tokenResult.output_tokens,
    cacheReadTokens: tokenResult.cache_read_tokens,
    cacheWriteTokens: tokenResult.cache_write_tokens,
    reasoningTokens: tokenResult.reasoning_tokens,
    totalTokens: tokenResult.total_tokens,
    totalCost: costSummary.cost,
    pricingStatus: costSummary.pricingStatus,
  });
});

// ============================================================================
// GET /api/v1/overview/daily-tokens
// ============================================================================

overviewRoutes.get('/api/v1/overview/daily-tokens', (c) => {
  const source = c.req.query('source');
  const window = c.req.query('window');
  const allTime = window === 'all';
  const days = allTime ? null : parseDaysParam(c.req.query('days'));

  if (source && !isTraceSource(source)) {
    return c.json({ error: 'Invalid source parameter' }, 400);
  }

  if (window && !allTime) {
    return c.json({ error: 'Invalid window parameter. Must be "all" when provided' }, 400);
  }

  if (!allTime && days === null) {
    return c.json({ error: 'Invalid days parameter. Must be an integer from 1 to 90' }, 400);
  }

  const db = getDatabase();
  const boundedDays = days ?? 30;
  const profileCond = profileFilter(c.req.query('profile'), 'std.session_id');
  if (profileCond === 'unknown') return c.json(UNKNOWN_PROFILE_ERROR, 400);
  // Source and profile scope, used by every query below.
  const scopeFilter = `${source ? 'AND std.source = ?' : ''}${profileCond ? ` AND ${profileCond.sql}` : ''}`;
  const scopeParams: string[] = [...(source ? [source] : []), ...(profileCond?.params ?? [])];
  const rows = allTime
    ? db.prepare(`
      SELECT
        std.usage_date AS date,
        COUNT(DISTINCT std.session_id) AS session_count,
        COALESCE(SUM(std.input_tokens), 0) AS input_tokens,
        COALESCE(SUM(std.output_tokens), 0) AS output_tokens,
        COALESCE(SUM(std.cache_read_tokens), 0) AS cache_read_tokens,
        COALESCE(SUM(std.cache_write_tokens), 0) AS cache_write_tokens,
        COALESCE(SUM(std.reasoning_tokens), 0) AS reasoning_tokens,
        COALESCE(SUM(std.total_tokens), 0) AS total_tokens
      FROM session_token_daily std
      WHERE std.usage_date IS NOT NULL
        ${scopeFilter}
      GROUP BY std.usage_date
      ORDER BY std.usage_date ASC
    `).all(...scopeParams) as DailyTokenRow[]
    : (() => {
      const sinceModifier = `-${boundedDays - 1} days`;
      const params: Array<string | number> = [
        sinceModifier,
        boundedDays,
        sinceModifier,
        ...scopeParams,
      ];
      return db.prepare(`
        WITH RECURSIVE day_series(day, n) AS (
          SELECT date('now', 'localtime', ?), 1
          UNION ALL
          SELECT date(day, '+1 day'), n + 1
          FROM day_series
          WHERE n < ?
        ),
        session_daily AS (
          SELECT
            std.usage_date AS day,
            COUNT(DISTINCT std.session_id) AS session_count,
            COALESCE(SUM(std.input_tokens), 0) AS input_tokens,
            COALESCE(SUM(std.output_tokens), 0) AS output_tokens,
            COALESCE(SUM(std.cache_read_tokens), 0) AS cache_read_tokens,
            COALESCE(SUM(std.cache_write_tokens), 0) AS cache_write_tokens,
            COALESCE(SUM(std.reasoning_tokens), 0) AS reasoning_tokens,
            COALESCE(SUM(std.total_tokens), 0) AS total_tokens
          FROM session_token_daily std
          WHERE std.usage_date >= date('now', 'localtime', ?)
            AND std.usage_date <= date('now', 'localtime')
            ${scopeFilter}
          GROUP BY std.usage_date
        )
        SELECT
          ds.day AS date,
          COALESCE(sd.session_count, 0) AS session_count,
          COALESCE(sd.input_tokens, 0) AS input_tokens,
          COALESCE(sd.output_tokens, 0) AS output_tokens,
          COALESCE(sd.cache_read_tokens, 0) AS cache_read_tokens,
          COALESCE(sd.cache_write_tokens, 0) AS cache_write_tokens,
          COALESCE(sd.reasoning_tokens, 0) AS reasoning_tokens,
          COALESCE(sd.total_tokens, 0) AS total_tokens
        FROM day_series ds
        LEFT JOIN session_daily sd ON sd.day = ds.day
        ORDER BY ds.day ASC
      `).all(...params) as DailyTokenRow[];
    })();
  const responseRows = allTime ? fillDailyTokenDateRange(rows) : rows;

  const costParams: SqlParam[] = allTime
    ? [...scopeParams]
    : [
      `-${boundedDays - 1} days`,
      ...scopeParams,
    ];
  const costWindowFilter = allTime
    ? ''
    : `
        AND std.usage_date >= date('now', 'localtime', ?)
        AND std.usage_date <= date('now', 'localtime')
      `;

  const costRows = getDailyTokenCostRows(
    db,
    `
      WHERE std.usage_date IS NOT NULL
        ${costWindowFilter}
        ${scopeFilter}
    `,
    costParams,
  );
  const costByDate = new Map<string, CostRollup>();
  const rowsByDate = new Map<string, SessionCostRow[]>();

  for (const row of costRows) {
    if (!row.day) continue;
    rowsByDate.set(row.day, [...(rowsByDate.get(row.day) ?? []), row]);
  }

  for (const [day, dayRows] of rowsByDate) {
    costByDate.set(day, rollUpSessionCosts(dayRows));
  }

  return c.json({
    days: responseRows.map((row) => {
      const costSummary = costByDate.get(row.date);
      return {
        date: row.date,
        sessionCount: row.session_count,
        inputTokens: row.input_tokens,
        outputTokens: row.output_tokens,
        cacheReadTokens: row.cache_read_tokens,
        cacheWriteTokens: row.cache_write_tokens,
        reasoningTokens: row.reasoning_tokens,
        totalTokens: row.total_tokens,
        cost: costSummary?.cost ?? null,
        pricingStatus: costSummary?.pricingStatus ?? 'unknown',
      };
    }),
  });
});

// ============================================================================
// 2b. GET /api/v1/overview/hourly-tokens
// ============================================================================

interface HourlyTokenRow {
  hour: number;
  session_count: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  reasoning_tokens: number;
  total_tokens: number;
}

/** SQL that reads one token field from messages.token_usage_json, 0 when missing. */
function usageField(field: string): string {
  return `COALESCE(json_extract(m.token_usage_json, '$.${field}'), 0)`;
}

/**
 * Token usage per local hour for today, for the Today chart.
 *
 * WHY messages, not session_token_daily: the daily rollup has one row per
 * day, so it cannot draw a chart inside one day. Each message stores its own
 * timestamp and token usage, so it can be bucketed by hour. For Claude Code
 * the daily rollup is built from the same message usage, so the hours add up
 * to the day's total. Messages without a valid usage JSON are skipped.
 *
 * Returns hours 0 to the current local hour, zero-filled, plus today's date.
 * Accepts the same `source` and `profile` filters as the other endpoints.
 */
overviewRoutes.get('/api/v1/overview/hourly-tokens', (c) => {
  const source = c.req.query('source');
  if (source && !isTraceSource(source)) {
    return c.json({ error: 'Invalid source parameter' }, 400);
  }
  const profileCond = profileFilter(c.req.query('profile'), 'm.session_id');
  if (profileCond === 'unknown') return c.json(UNKNOWN_PROFILE_ERROR, 400);

  const conditions = [
    "json_valid(m.token_usage_json)",
    "date(m.timestamp, 'localtime') = date('now', 'localtime')",
  ];
  const params: string[] = [];
  if (source) {
    conditions.push('s.source = ?');
    params.push(source);
  }
  if (profileCond) {
    conditions.push(profileCond.sql);
    params.push(...profileCond.params);
  }

  const db = getDatabase();
  const fields = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens'];
  const componentSum = fields.map(usageField).join(' + ');
  const rows = db.prepare(`
    SELECT
      CAST(strftime('%H', m.timestamp, 'localtime') AS INTEGER) AS hour,
      COUNT(DISTINCT m.session_id) AS session_count,
      SUM(${usageField('inputTokens')}) AS input_tokens,
      SUM(${usageField('outputTokens')}) AS output_tokens,
      SUM(${usageField('cacheReadTokens')}) AS cache_read_tokens,
      SUM(${usageField('cacheWriteTokens')}) AS cache_write_tokens,
      SUM(${usageField('reasoningTokens')}) AS reasoning_tokens,
      SUM(COALESCE(json_extract(m.token_usage_json, '$.totalTokens'), ${componentSum})) AS total_tokens
    FROM messages m
    JOIN sessions s ON s.id = m.session_id
    WHERE ${conditions.join(' AND ')}
    GROUP BY hour
  `).all(...params) as HourlyTokenRow[];

  const now = db.prepare(
    "SELECT date('now', 'localtime') AS date, CAST(strftime('%H', 'now', 'localtime') AS INTEGER) AS hour"
  ).get() as { date: string; hour: number };
  const byHour = new Map(rows.map((row) => [row.hour, row]));

  return c.json({
    date: now.date,
    hours: Array.from({ length: now.hour + 1 }, (_, hour) => {
      const row = byHour.get(hour);
      return {
        hour,
        sessionCount: row?.session_count ?? 0,
        inputTokens: row?.input_tokens ?? 0,
        outputTokens: row?.output_tokens ?? 0,
        cacheReadTokens: row?.cache_read_tokens ?? 0,
        cacheWriteTokens: row?.cache_write_tokens ?? 0,
        reasoningTokens: row?.reasoning_tokens ?? 0,
        totalTokens: row?.total_tokens ?? 0,
      };
    }),
  });
});

// ============================================================================
// Rankings: shared helpers
// ============================================================================

/** One ranking row: the usage of one model or one project in the window. */
export interface UsageRank {
  key: string;
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  /** Share of all tokens in the window, 0 to 100, two decimals. */
  percent: number;
  cost: number | null;
  pricingStatus: PricingStatus;
}

/**
 * Ranks daily usage rows by a key (a model or a project).
 *
 * WHY: the rankings must count the tokens used inside the period, the same
 * way as the header totals. So they take the daily rollup rows of the period:
 * a session that started before the period counts with its tokens inside the
 * period only, and a session that started inside it does not bring its
 * earlier days. The percent is of all rows, also rows without a key (a session
 * with no model yet), so the shares add up to 100 or less.
 *
 * WHAT: groups the rows by `keyOf` (an empty key skips the row), adds up the
 * token channels, counts distinct sessions, prices each group and sorts by
 * tokens, highest first.
 */
export function rankUsage(
  rows: SessionCostRow[],
  keyOf: (row: SessionCostRow) => string | null,
): UsageRank[] {
  const allTokens = rows.reduce((sum, row) => sum + row.totalTokens, 0);
  const groups = new Map<string, SessionCostRow[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }

  return [...groups].map(([key, group]) => {
    const sum = (pick: (row: SessionCostRow) => number | undefined) =>
      group.reduce((total, row) => total + (pick(row) ?? 0), 0);
    const totalTokens = sum((row) => row.totalTokens);
    const { cost, pricingStatus } = rollUpSessionCosts(group);
    return {
      key,
      sessionCount: new Set(group.map((row) => row.id)).size,
      inputTokens: sum((row) => row.inputTokens),
      outputTokens: sum((row) => row.outputTokens),
      cacheReadTokens: sum((row) => row.cacheReadTokens),
      cacheWriteTokens: sum((row) => row.cacheWriteTokens),
      reasoningTokens: sum((row) => row.reasoningTokens),
      totalTokens,
      percent: allTokens > 0 ? Math.round((totalTokens / allTokens) * 10000) / 100 : 0,
      cost,
      pricingStatus,
    };
  }).sort((a, b) => b.totalTokens - a.totalTokens);
}

/**
 * Daily rollup rows of the window for the source and profile.
 *
 * WHY: one place for the filter both rankings use, so they match the header
 * totals (`/overview/aggregates` uses the same window rule on the rollup).
 */
function getWindowUsageRows(
  db: IngestDatabase,
  window: string,
  source: string | undefined,
  profileCond: ProfileFilter | null,
): SessionCostRow[] {
  const conditions: string[] = [];
  const params: SqlParam[] = [];
  if (source) {
    conditions.push('std.source = ?');
    params.push(source);
  }
  if (profileCond) {
    conditions.push(profileCond.sql);
    params.push(...profileCond.params);
  }
  const dateCondition = getRollupDateCondition('std.usage_date', window);
  if (dateCondition) conditions.push(dateCondition);
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return getDailyTokenCostRows(db, whereClause, params);
}

/** Puts the highest cost first (unknown cost last) when asked; else keeps the token order. */
function sortRanking<T extends { cost: number | null }>(ranking: T[], sortBy: string): T[] {
  return sortBy === 'cost'
    ? [...ranking].sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1))
    : ranking;
}

// ============================================================================
// GET /api/v1/overview/top-models
// ============================================================================

overviewRoutes.get('/api/v1/overview/top-models', (c) => {
  const source = c.req.query('source');
  const window = c.req.query('window') || '7d';
  const sortBy = c.req.query('sortBy') || 'tokens';

  // Validate source
  if (source && !isTraceSource(source)) {
    return c.json({ error: 'Invalid source parameter' }, 400);
  }

  // Validate sortBy
  const validSortBy = ['tokens', 'cost'];
  if (sortBy && !validSortBy.includes(sortBy)) {
    return c.json({ error: 'Invalid sortBy parameter. Must be "tokens" or "cost"' }, 400);
  }

  // Validate and cap limit
  const limit = clampLimit(c.req.query('limit'), 10, 50);

  const profileCond = profileFilter(c.req.query('profile'), 'std.session_id');
  if (profileCond === 'unknown') return c.json(UNKNOWN_PROFILE_ERROR, 400);

  // Each message's tokens go to that message's model (rows without one: the
  // session's latest real model), merged by canonical name.
  const rows = getWindowUsageRows(getDatabase(), window, source, profileCond);
  const ranking = rankUsage(rows, (row) => getCanonicalModelKey(row.model)).map((rank) => ({
    name: getDisplayModelName(rank.key) ?? rank.key,
    sessionCount: rank.sessionCount,
    inputTokens: rank.inputTokens,
    outputTokens: rank.outputTokens,
    cacheReadTokens: rank.cacheReadTokens,
    cacheWriteTokens: rank.cacheWriteTokens,
    reasoningTokens: rank.reasoningTokens,
    totalTokens: rank.totalTokens,
    sharePercent: rank.percent,
    cost: rank.cost,
    pricingStatus: rank.pricingStatus,
  }));

  return c.json({ models: sortRanking(ranking, sortBy).slice(0, limit) });
});

// ============================================================================
// GET /api/v1/overview/top-projects
// ============================================================================

overviewRoutes.get('/api/v1/overview/top-projects', (c) => {
  const source = c.req.query('source');
  const window = c.req.query('window') || '7d';
  const sortBy = c.req.query('sortBy') || 'tokens';

  if (!['tokens', 'cost'].includes(sortBy)) {
    return c.json({ error: 'Invalid sortBy parameter. Must be "tokens" or "cost"' }, 400);
  }

  // Validate source
  if (source && !isTraceSource(source)) {
    return c.json({ error: 'Invalid source parameter' }, 400);
  }

  // Validate and cap limit
  const limit = clampLimit(c.req.query('limit'), 10, 50);

  const profileCond = profileFilter(c.req.query('profile'), 'std.session_id');
  if (profileCond === 'unknown') return c.json(UNKNOWN_PROFILE_ERROR, 400);
  const sessionProfileCond = profileFilter(c.req.query('profile'), 's.id') as ProfileFilter | null;

  const db = getDatabase();
  const rows = getWindowUsageRows(db, window, source, profileCond);

  // Turns: your messages sent in the window, the rule of the overview turns.
  const activityStart = activityStartSql(window);
  const turnRows = db.prepare(`
    SELECT s.project AS project, COUNT(*) AS turns
    FROM messages m
    JOIN sessions s ON s.id = m.session_id
    WHERE m.role = 'user'
      ${activityStart ? `AND m.timestamp >= ${activityStart}` : ''}
      ${source ? 'AND s.source = ?' : ''}
      ${sessionProfileCond ? `AND ${sessionProfileCond.sql}` : ''}
    GROUP BY s.project
  `).all(...(source ? [source] : []), ...(sessionProfileCond?.params ?? [])) as Array<{ project: string; turns: number }>;
  const turnsByProject = new Map(turnRows.map((row) => [row.project, row.turns]));

  const ranking = rankUsage(rows, (row) => row.project).map((rank) => ({
    project: rank.key,
    sessionCount: rank.sessionCount,
    turnCount: turnsByProject.get(rank.key) ?? 0,
    inputTokens: rank.inputTokens,
    outputTokens: rank.outputTokens,
    cacheReadTokens: rank.cacheReadTokens,
    cacheWriteTokens: rank.cacheWriteTokens,
    reasoningTokens: rank.reasoningTokens,
    totalTokens: rank.totalTokens,
    rankWeight: rank.percent,
    cost: rank.cost,
    pricingStatus: rank.pricingStatus,
  }));

  return c.json({ projects: sortRanking(ranking, sortBy).slice(0, limit) });
});
