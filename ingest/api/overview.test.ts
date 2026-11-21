/**
 * Overview API Tests — Golden Fixture Suite
 *
 * Tests the overview endpoints with isolated SQLite databases
 * and golden fixture data covering dates, models and edge cases. Rows with
 * the source 'other' are there on purpose: a `source=claude-code` filter must
 * exclude them.
 *
 * Pattern: open temp DB, run schema, insert fixtures, mount routes.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID } from 'crypto';
import Database from 'better-sqlite3';
import { Hono } from 'hono';
import { openDatabase, closeDatabase, initSchema, getDatabase } from '../db/index.js';
import { overviewRoutes, rankUsage } from './overview.js';
import { estimateModelCost } from '../pricing/model-pricing.js';

// Day-bucket keys are derived in the user's local timezone (see
// dateKeyFromTimestamp / getRollupDateCondition), so tests must expect local
// dates rather than UTC. Keeps the suite timezone-independent.
function localDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// ============================================================================
// Test infrastructure
// ============================================================================

let dbPath: string;

function createApp(): Hono {
  const app = new Hono();
  app.route('/', overviewRoutes);
  return app;
}

// ============================================================================
// Golden Fixture Data
// ============================================================================

function insertFixtures(db: Database.Database): void {
  const now = new Date();
  const today = now.toISOString().replace('T', ' ').split('.')[0];

  // 5 days ago
  const fiveDaysAgo = new Date(now.getTime() - 5 * 86400000)
    .toISOString().replace('T', ' ').split('.')[0];

  // 15 days ago
  const fifteenDaysAgo = new Date(now.getTime() - 15 * 86400000)
    .toISOString().replace('T', ' ').split('.')[0];

  // 40 days ago
  const fortyDaysAgo = new Date(now.getTime() - 40 * 86400000)
    .toISOString().replace('T', ' ').split('.')[0];

  const insertSession = db.prepare(`
    INSERT INTO sessions (
      id, source, project, name, started_at, ended_at, status,
      message_count, user_message_count, total_output_tokens, total_input_tokens,
      has_tool_calls, file_path, file_mtime
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Session 1: other, today, active
  insertSession.run(
    'o-1', 'other', 'project-alpha', 'Alpha task',
    today, null, 'active',
    10, 5, 5000, 3000,
    1, '/tmp/o-1.jsonl', today,
  );

  // Session 2: other, 5 days ago, completed
  insertSession.run(
    'o-2', 'other', 'project-beta', 'Beta analysis',
    fiveDaysAgo, fiveDaysAgo, 'idle',
    8, 4, 3000, 2000,
    1, '/tmp/o-2.jsonl', fiveDaysAgo,
  );

  // Session 3: claude-code, 5 days ago, completed
  insertSession.run(
    'cc-1', 'claude-code', 'project-alpha', 'Code review',
    fiveDaysAgo, fiveDaysAgo, 'idle',
    20, 10, 10000, 8000,
    1, '/tmp/cc-1.jsonl', fiveDaysAgo,
  );

  // Session 4: claude-code, 15 days ago, error
  insertSession.run(
    'cc-2', 'claude-code', 'project-gamma', 'Failed deploy',
    fifteenDaysAgo, fifteenDaysAgo, 'error',
    5, 3, 2000, 1000,
    0, '/tmp/cc-2.jsonl', fifteenDaysAgo,
  );

  // Session 5: other, 40 days ago, completed
  insertSession.run(
    'o-4', 'other', 'project-alpha', 'Old task',
    fortyDaysAgo, fortyDaysAgo, 'idle',
    6, 3, 4000, 2000,
    0, '/tmp/o-4.jsonl', fortyDaysAgo,
  );

  // Session 6: no user messages (an automation)
  insertSession.run(
    'o-auto-1', 'other', 'project-alpha', 'Auto deploy',
    today, today, 'idle',
    4, 0, 2000, 1000,
    1, '/tmp/o-auto-1.jsonl', today,
  );

  // Session 7: no user messages, another day
  insertSession.run(
    'o-auto-2', 'other', 'project-beta', 'Auto deploy v2',
    fiveDaysAgo, fiveDaysAgo, 'idle',
    3, 0, 1500, 800,
    1, '/tmp/o-auto-2.jsonl', fiveDaysAgo,
  );

  // Session 8: with user messages (not an automation)
  insertSession.run(
    'o-3', 'other', 'project-alpha', 'Manual agent task',
    fiveDaysAgo, fiveDaysAgo, 'idle',
    10, 5, 3000, 2000,
    1, '/tmp/o-3.jsonl', fiveDaysAgo,
  );

  // Activity: the overview counts sessions and turns from message times.
  // Give each session its user messages (its turns) at its start time, or one
  // assistant message when it has no turns, so it is active in its window.
  const activityRows = db.prepare('SELECT id, started_at, user_message_count FROM sessions').all() as Array<{ id: string; started_at: string; user_message_count: number }>;
  const insertActivity = db.prepare('INSERT INTO messages (id, session_id, ordinal, role, content, timestamp) VALUES (?, ?, ?, ?, ?, ?)');
  for (const row of activityRows) {
    const at = new Date(row.started_at.includes('T') ? row.started_at : row.started_at.replace(' ', 'T') + 'Z').toISOString();
    const turns = row.user_message_count;
    for (let i = 0; i < Math.max(turns, 1); i++) {
      insertActivity.run(`activity-${row.id}-${i}`, row.id, 1000 + i, turns > 0 ? 'user' : 'assistant', 'x', at);
    }
  }

  db.exec(`
    INSERT INTO session_token_daily (
      session_id,
      source,
      project,
      usage_date,
      attribution,
      input_tokens,
      output_tokens,
      cache_read_tokens,
      cache_write_tokens,
      reasoning_tokens,
      total_tokens
    )
    SELECT
      id,
      source,
      project,
      date(started_at, 'localtime'),
      'session',
      COALESCE(total_input_tokens, 0),
      COALESCE(total_output_tokens, 0),
      COALESCE(total_cache_read_tokens, 0),
      COALESCE(total_cache_write_tokens, 0),
      COALESCE(total_reasoning_tokens, 0),
      COALESCE(total_input_tokens, 0) + COALESCE(total_output_tokens, 0)
    FROM sessions
    WHERE started_at IS NOT NULL
  `);

  // Insert messages with model info for top-models
  const insertMessage = db.prepare(`
    INSERT INTO messages (id, session_id, ordinal, role, content, model)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  // Messages for o-1 (model: claude-test-model)
  insertMessage.run('msg-o1-1', 'o-1', 1, 'user', 'Hello', null);
  insertMessage.run('msg-o1-2', 'o-1', 2, 'assistant', 'Hi there', 'claude-test-model');
  insertMessage.run('msg-o1-3', 'o-1', 3, 'assistant', 'Second reply', 'claude-test-model');

  // Messages for o-2 (model: claude-test-model)
  insertMessage.run('msg-o2-1', 'o-2', 1, 'user', 'Analyze this', null);
  insertMessage.run('msg-o2-2', 'o-2', 2, 'assistant', 'Analysis complete', 'claude-test-model');

  // Messages for cc-1 (model: claude-sonnet-4-20250514)
  insertMessage.run('msg-cc1-1', 'cc-1', 1, 'user', 'Review code', null);
  insertMessage.run('msg-cc1-2', 'cc-1', 2, 'assistant', 'Code looks good', 'claude-sonnet-4-20250514');
  insertMessage.run('msg-cc1-3', 'cc-1', 3, 'assistant', 'Synthetic control', '<synthetic>');

  // Messages for cc-2 (model: claude-sonnet-4-20250514)
  insertMessage.run('msg-cc2-1', 'cc-2', 1, 'user', 'Deploy this', null);
  insertMessage.run('msg-cc2-2', 'cc-2', 2, 'assistant', 'Deploy failed', 'claude-sonnet-4-20250514');

  // Messages for o-4 (model: claude-old-model)
  insertMessage.run('msg-o4-1', 'o-4', 1, 'user', 'Run task', null);
  insertMessage.run('msg-o4-2', 'o-4', 2, 'assistant', 'Task done', 'claude-old-model');
  insertMessage.run('msg-o3-2', 'o-3', 2, 'assistant', 'No model resolved', '');
}

/**
 * Adds a claude-code session in project-alpha that started 10 days ago and is
 * still used today: 5000 tokens and one turn on its first day, 999 tokens and
 * one turn today. WHY: a period must count only its own part of such a
 * session. Returns a function that removes the session again.
 */
function insertLongSession(db: Database.Database): () => void {
  const now = new Date();
  const tenDaysAgo = new Date(now.getTime() - 10 * 86400000);
  db.prepare(`
    INSERT INTO sessions (id, source, project, name, started_at, status, user_message_count, total_input_tokens, total_output_tokens, file_path)
    VALUES ('cc-long', 'claude-code', 'project-alpha', 'Long session', ?, 'idle', 2, 2222, 3777, '/tmp/cc-long.jsonl')
  `).run(tenDaysAgo.toISOString());
  const insertMessage = db.prepare('INSERT INTO messages (id, session_id, ordinal, role, content, model, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?)');
  insertMessage.run('long-1', 'cc-long', 1, 'user', 'start', null, tenDaysAgo.toISOString());
  insertMessage.run('long-2', 'cc-long', 2, 'user', 'again', null, now.toISOString());
  insertMessage.run('long-3', 'cc-long', 3, 'assistant', 'done', 'claude-sonnet-4-20250514', now.toISOString());
  const insertDaily = db.prepare(`
    INSERT INTO session_token_daily (session_id, source, project, usage_date, attribution, input_tokens, output_tokens, total_tokens)
    VALUES ('cc-long', 'claude-code', 'project-alpha', ?, 'event', ?, ?, ?)
  `);
  insertDaily.run(localDateKey(tenDaysAgo), 2000, 3000, 5000);
  insertDaily.run(localDateKey(now), 222, 777, 999);
  return () => {
    db.prepare("DELETE FROM session_token_daily WHERE session_id = 'cc-long'").run();
    db.prepare("DELETE FROM messages WHERE session_id = 'cc-long'").run();
    db.prepare("DELETE FROM sessions WHERE id = 'cc-long'").run();
  };
}

// ============================================================================
// Tests
// ============================================================================

describe('rankUsage', () => {
  const row = (id: string, model: string | null, totalTokens: number): Parameters<typeof rankUsage>[0][number] => ({
    id,
    source: 'claude-code',
    project: 'p',
    day: '2026-11-14',
    model,
    relationshipType: null,
    inputTokens: totalTokens,
    outputTokens: 0,
    totalTokens,
  });

  it('adds up each key, counts sessions once, and sorts by tokens', () => {
    const ranking = rankUsage(
      [row('s1', 'b', 10), row('s1', 'b', 20), row('s2', 'a', 50), row('s3', 'b', 5)],
      (r) => r.model,
    );
    expect(ranking.map((r) => [r.key, r.sessionCount, r.totalTokens])).toEqual([['a', 1, 50], ['b', 2, 35]]);
  });

  it('skips rows without a key but keeps their tokens in the percent base', () => {
    const ranking = rankUsage([row('s1', 'a', 30), row('s2', null, 70), row('s3', '', 0)], (r) => r.model);
    expect(ranking).toHaveLength(1);
    expect(ranking[0].percent).toBe(30);
  });

  it('gives 0 percent and no rows for no usage', () => {
    expect(rankUsage([], (r) => r.model)).toEqual([]);
    expect(rankUsage([row('s1', 'a', 0)], (r) => r.model)[0].percent).toBe(0);
  });
});

describe('overview endpoints', () => {
  let app: Hono;

  beforeAll(() => {
    dbPath = join(tmpdir(), `overview-test-${randomUUID()}.db`);
    openDatabase({ path: dbPath });
    initSchema();
    const db = getDatabase();
    insertFixtures(db);
    app = createApp();
  });

  afterAll(() => {
    closeDatabase();
    rmSync(dbPath, { force: true });
    rmSync(`${dbPath}-shm`, { force: true });
    rmSync(`${dbPath}-wal`, { force: true });
  });

  // ==========================================================================
  // Aggregates
  // ==========================================================================

  describe('GET /api/v1/overview/aggregates', () => {
    it('returns correct counts for 7d window (default)', async () => {
      const res = await app.request('/api/v1/overview/aggregates');
      expect(res.status).toBe(200);
      const body = await res.json();

      // Sessions: o-1 (today), o-2 (5d ago), cc-1 (5d ago), o-3 (5d ago), o-auto-1 (today), o-auto-2 (5d ago) = 6
      // Projects: alpha, beta = 2
      // user_message_count sum: 5+4+10+5+0+0 = 24
      expect(body.sessionCount).toBe(6);
      expect(body.projectCount).toBe(2);
      expect(body.turnCount).toBe(24);
      expect(body.inputTokens).toBe(16800);
      expect(body.outputTokens).toBe(24500);
      expect(body.totalTokens).toBe(body.inputTokens + body.outputTokens);
      expect(body.totalCost).toBe(0.174);
      expect(body.pricingStatus).toBe('partial');
    });

    it('returns correct counts for today window', async () => {
      const res = await app.request('/api/v1/overview/aggregates?window=today');
      expect(res.status).toBe(200);
      const body = await res.json();

      // o-1 + o-auto-1 are today
      expect(body.sessionCount).toBe(2);
      expect(body.projectCount).toBe(1);
      expect(body.inputTokens).toBe(4000);
      expect(body.outputTokens).toBe(7000);
      expect(body.totalCost).toBeNull();
      expect(body.pricingStatus).toBe('unknown');
    });

    it('returns correct counts for 30d window', async () => {
      const res = await app.request('/api/v1/overview/aggregates?window=30d');
      expect(res.status).toBe(200);
      const body = await res.json();

      // Sessions within 30d: o-1, o-2, cc-1, cc-2, o-3, o-auto-1, o-auto-2 = 7
      expect(body.sessionCount).toBe(7);
      expect(body.projectCount).toBe(3); // alpha, beta, gamma
      expect(body.totalCost).toBe(0.207);
      expect(body.pricingStatus).toBe('partial');
    });

    it('filters by source', async () => {
      const res = await app.request('/api/v1/overview/aggregates?source=claude-code&window=30d');
      expect(res.status).toBe(200);
      const body = await res.json();

      // cc-1 + cc-2 = 2 claude-code sessions within 30d (alpha, gamma)
      expect(body.sessionCount).toBe(2);
      expect(body.projectCount).toBe(2);
    });

    it('returns all data when source is omitted (no source filter)', async () => {
      const res = await app.request('/api/v1/overview/aggregates?window=30d');
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.sessionCount).toBe(7);
    });

    it('returns 400 for invalid source', async () => {
      const res = await app.request('/api/v1/overview/aggregates?source=invalid');
      expect(res.status).toBe(400);
    });

    it('returns 400 for invalid window', async () => {
      const res = await app.request('/api/v1/overview/aggregates?window=invalid');
      expect(res.status).toBe(400);
    });
  });

  // ==========================================================================
  // Daily Tokens
  // ==========================================================================

  describe('GET /api/v1/overview/daily-tokens', () => {
    it('returns a zero-filled 30 day token series by default', async () => {
      const res = await app.request('/api/v1/overview/daily-tokens');
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.days).toHaveLength(30);
      expect(body.days[0]).toHaveProperty('date');
      expect(body.days[0]).toHaveProperty('sessionCount');
      expect(body.days[0]).toHaveProperty('inputTokens');
      expect(body.days[0]).toHaveProperty('outputTokens');
      expect(body.days[0]).toHaveProperty('cacheReadTokens');
      expect(body.days[0]).toHaveProperty('cacheWriteTokens');
      expect(body.days[0]).toHaveProperty('reasoningTokens');
      expect(body.days[0]).toHaveProperty('totalTokens');
      expect(body.days[0]).toHaveProperty('cost');
      expect(body.days[0]).toHaveProperty('pricingStatus');

      const zeroDays = body.days.filter((day: { totalTokens: number }) => day.totalTokens === 0);
      expect(zeroDays.length).toBeGreaterThan(0);
    });

    it('aggregates daily token totals for the 30 day window', async () => {
      const res = await app.request('/api/v1/overview/daily-tokens');
      expect(res.status).toBe(200);
      const body = await res.json();

      const today = localDateKey(new Date());
      const fiveDaysAgo = localDateKey(new Date(Date.now() - 5 * 86400000));
      const fifteenDaysAgo = localDateKey(new Date(Date.now() - 15 * 86400000));

      const byDate = new Map(
        body.days.map((day: {
          date: string;
          sessionCount: number;
          totalTokens: number;
          cost: number | null;
          pricingStatus: string;
        }) => [day.date, day]),
      );

      expect(byDate.get(today)).toMatchObject({
        sessionCount: 2,
        totalTokens: 11000,
        cost: null,
        pricingStatus: 'unknown',
      });
      expect(byDate.get(fiveDaysAgo)).toMatchObject({
        sessionCount: 4,
        totalTokens: 30300,
        cost: 0.174,
        pricingStatus: 'partial',
      });
      expect(byDate.get(fifteenDaysAgo)).toMatchObject({
        sessionCount: 1,
        totalTokens: 3000,
        cost: 0.033,
        pricingStatus: 'priced',
      });
    });

    it('filters daily token totals by source', async () => {
      const res = await app.request('/api/v1/overview/daily-tokens?source=claude-code');
      expect(res.status).toBe(200);
      const body = await res.json();

      const fiveDaysAgo = localDateKey(new Date(Date.now() - 5 * 86400000));
      const day = body.days.find((row: { date: string }) => row.date === fiveDaysAgo);
      expect(day).toMatchObject({ sessionCount: 1, totalTokens: 18000 });
    });

    it('returns a continuous earliest-to-latest token series for the all-time overview window', async () => {
      const res = await app.request('/api/v1/overview/daily-tokens?window=all');
      expect(res.status).toBe(200);
      const body = await res.json();

      const today = localDateKey(new Date());
      const fiveDaysAgo = localDateKey(new Date(Date.now() - 5 * 86400000));
      const fifteenDaysAgo = localDateKey(new Date(Date.now() - 15 * 86400000));
      const thirtyNineDaysAgo = localDateKey(new Date(Date.now() - 39 * 86400000));
      const fortyDaysAgo = localDateKey(new Date(Date.now() - 40 * 86400000));

      const byDate = new Map(
        body.days.map((day: {
          date: string;
          sessionCount: number;
          totalTokens: number;
          cost: number | null;
          pricingStatus: string;
        }) => [day.date, day]),
      );

      expect(body.days).toHaveLength(41);
      expect(body.days[0].date).toBe(fortyDaysAgo);
      expect(body.days[body.days.length - 1].date).toBe(today);
      expect(byDate.get(fortyDaysAgo)).toMatchObject({ sessionCount: 1, totalTokens: 6000 });
      expect(byDate.get(thirtyNineDaysAgo)).toMatchObject({
        sessionCount: 0,
        totalTokens: 0,
        cost: null,
        pricingStatus: 'unknown',
      });
      expect(byDate.get(fifteenDaysAgo)).toMatchObject({ sessionCount: 1, totalTokens: 3000 });
      expect(byDate.get(fiveDaysAgo)).toMatchObject({ sessionCount: 4, totalTokens: 30300 });
      expect(byDate.get(today)).toMatchObject({ sessionCount: 2, totalTokens: 11000 });
    });

    it('filters all-time daily token totals by source', async () => {
      const res = await app.request('/api/v1/overview/daily-tokens?source=claude-code&window=all');
      expect(res.status).toBe(200);
      const body = await res.json();

      const fifteenDaysAgo = localDateKey(new Date(Date.now() - 15 * 86400000));
      const fiveDaysAgo = localDateKey(new Date(Date.now() - 5 * 86400000));

      // Series spans only the claude-code rows: cc-2 (15d ago) to cc-1 (5d ago).
      expect(body.days).toHaveLength(11);
      expect(body.days[0]).toMatchObject({
        date: fifteenDaysAgo,
        sessionCount: 1,
        totalTokens: 3000,
      });
      expect(body.days[body.days.length - 1]).toMatchObject({
        date: fiveDaysAgo,
        sessionCount: 1,
        totalTokens: 18000,
      });
    });

    it('counts today tokens for sessions that started on a previous day', async () => {
      const db = getDatabase();
      const today = localDateKey(new Date());
      const fiveDaysAgo = new Date(Date.now() - 5 * 86400000).toISOString().replace('T', ' ').split('.')[0];

      db.prepare(`
        INSERT INTO sessions (
          id, source, project, name, started_at, ended_at, status,
          message_count, user_message_count, total_output_tokens, total_input_tokens,
          has_tool_calls, file_path, file_mtime
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        'cc-cross-day',
        'claude-code',
        'project-alpha',
        'Cross day Claude',
        fiveDaysAgo,
        `${today} 12:00:00`,
        'idle',
        1,
        0,
        777,
        222,
        0,
        '/tmp/cc-cross-day.jsonl',
        `${today} 12:00:00`,
      );
      db.prepare(`
        INSERT INTO session_token_daily (
          session_id, source, project, usage_date, attribution,
          input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
          reasoning_tokens, total_tokens
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run('cc-cross-day', 'claude-code', 'project-alpha', today, 'event', 222, 777, 0, 0, 0, 999);

      try {
        const dailyRes = await app.request('/api/v1/overview/daily-tokens?source=claude-code&days=1');
        expect(dailyRes.status).toBe(200);
        const dailyBody = await dailyRes.json();
        expect(dailyBody.days[dailyBody.days.length - 1]).toMatchObject({
          date: today,
          sessionCount: 1,
          inputTokens: 222,
          outputTokens: 777,
          totalTokens: 999,
        });

        const aggregateRes = await app.request('/api/v1/overview/aggregates?source=claude-code&window=today');
        expect(aggregateRes.status).toBe(200);
        const aggregateBody = await aggregateRes.json();
        expect(aggregateBody.sessionCount).toBe(0);
        expect(aggregateBody.inputTokens).toBe(222);
        expect(aggregateBody.outputTokens).toBe(777);
        expect(aggregateBody.totalTokens).toBe(999);
      } finally {
        db.prepare('DELETE FROM session_token_daily WHERE session_id = ?').run('cc-cross-day');
        db.prepare('DELETE FROM sessions WHERE id = ?').run('cc-cross-day');
      }
    });

    it('supports a bounded custom day count', async () => {
      const res = await app.request('/api/v1/overview/daily-tokens?days=7');
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.days).toHaveLength(7);
    });

    it('returns 400 for invalid source', async () => {
      const res = await app.request('/api/v1/overview/daily-tokens?source=invalid');
      expect(res.status).toBe(400);
    });

    it('returns 400 for invalid days', async () => {
      const res = await app.request('/api/v1/overview/daily-tokens?days=999');
      expect(res.status).toBe(400);
    });

    it('returns 400 for unsupported daily token windows', async () => {
      const res = await app.request('/api/v1/overview/daily-tokens?window=30d');
      expect(res.status).toBe(400);
    });
  });

  // ==========================================================================
  // Top Models
  // ==========================================================================

  describe('GET /api/v1/overview/top-models', () => {
    it('returns models with sharePercent summing to ~100', async () => {
      const res = await app.request('/api/v1/overview/top-models');
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.models.length).toBeGreaterThan(0);
      const totalShare = body.models.reduce(
        (sum: number, m: { sharePercent: number }) => sum + m.sharePercent,
        0,
      );
      // Share may not sum to 100% because sessions without model-tagged
      // messages (e.g. automations) still contribute to total tokens
      expect(totalShare).toBeGreaterThan(0);
      expect(totalShare).toBeLessThanOrEqual(101);
    });

    it('includes model name and token counts', async () => {
      const res = await app.request('/api/v1/overview/top-models');
      expect(res.status).toBe(200);
      const body = await res.json();

      const modelNames = body.models.map((m: { name: string }) => m.name);
      expect(modelNames).toContain('claude-test-model');
      expect(modelNames).toContain('claude-sonnet-4-20250514');

      for (const m of body.models) {
        expect(m).toHaveProperty('name');
        expect(m).toHaveProperty('sessionCount');
        expect(m).toHaveProperty('inputTokens');
        expect(m).toHaveProperty('outputTokens');
        expect(m).toHaveProperty('totalTokens');
        expect(m).toHaveProperty('sharePercent');
        expect(m).toHaveProperty('cost');
        expect(m).toHaveProperty('pricingStatus');
      }

      const byName = new Map(body.models.map((m: {
        name: string;
        cost: number | null;
        pricingStatus: string;
      }) => [m.name, m]));
      expect(byName.get('claude-sonnet-4-20250514')).toMatchObject({
        cost: 0.174,
        pricingStatus: 'priced',
      });
      expect(byName.get('claude-test-model')).toMatchObject({
        cost: null,
        pricingStatus: 'unknown',
      });
    });

    it('does not duplicate session totals across repeated model-tagged messages', async () => {
      const res = await app.request('/api/v1/overview/top-models');
      expect(res.status).toBe(200);
      const body = await res.json();

      const byName = new Map(
        body.models.map((model: {
          name: string;
          sessionCount: number;
          totalTokens: number;
        }) => [model.name, model]),
      );

      expect(byName.get('claude-test-model')).toMatchObject({
        sessionCount: 2,
        totalTokens: 13000,
      });
      expect(byName.get('claude-sonnet-4-20250514')).toMatchObject({
        sessionCount: 1,
        totalTokens: 18000,
      });
    });

    it('merges same-model totals across sessions after canonical normalization', async () => {
      const db = getDatabase();
      const now = new Date();
      const today = now.toISOString().replace('T', ' ').split('.')[0];
      const fiveDaysAgo = new Date(now.getTime() - 5 * 86400000)
        .toISOString().replace('T', ' ').split('.')[0];

      const insertSession = db.prepare(`
        INSERT INTO sessions (
          id, source, project, name, started_at, ended_at, status,
          message_count, user_message_count, total_output_tokens, total_input_tokens,
          has_tool_calls, file_path, file_mtime
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertMessage = db.prepare(`
        INSERT INTO messages (id, session_id, ordinal, role, content, model)
        VALUES (?, ?, ?, ?, ?, ?)
      `);

      insertSession.run(
        'cc-prefix-1', 'claude-code', 'project-delta', 'Plain id',
        fiveDaysAgo, fiveDaysAgo, 'idle',
        6, 3, 2000, 1000,
        0, '/tmp/cc-prefix-1.jsonl', fiveDaysAgo,
      );
      insertSession.run(
        'cc-prefix-2', 'claude-code', 'project-epsilon', 'Prefixed id',
        today, today, 'idle',
        4, 2, 1200, 800,
        0, '/tmp/cc-prefix-2.jsonl', today,
      );
      insertMessage.run('msg-ccprefix1-1', 'cc-prefix-1', 1, 'user', 'Plain model id', null);
      insertMessage.run('msg-ccprefix1-2', 'cc-prefix-1', 2, 'assistant', 'Plain', 'claude-opus-4-7');
      insertMessage.run('msg-ccprefix2-1', 'cc-prefix-2', 1, 'user', 'Use prefixed model', null);
      insertMessage.run('msg-ccprefix2-2', 'cc-prefix-2', 2, 'assistant', 'Prefixed', 'anthropic/claude-opus-4-7');
      // The rankings read the daily rollup, which sync writes with each session.
      const insertDaily = db.prepare(`
        INSERT INTO session_token_daily (session_id, source, project, usage_date, attribution, input_tokens, output_tokens, total_tokens)
        VALUES (?, 'claude-code', ?, ?, 'session', ?, ?, ?)
      `);
      insertDaily.run('cc-prefix-1', 'project-delta', localDateKey(new Date(now.getTime() - 5 * 86400000)), 1000, 2000, 3000);
      insertDaily.run('cc-prefix-2', 'project-epsilon', localDateKey(now), 800, 1200, 2000);

      const res = await app.request('/api/v1/overview/top-models');
      expect(res.status).toBe(200);
      const body = await res.json();

      const byName = new Map(
        body.models.map((model: {
          name: string;
          sessionCount: number;
          totalTokens: number;
          cost: number | null;
        }) => [model.name, model]),
      );

      // Opus 4.7: $5 input, $25 output per 1M tokens.
      // 1,800 input and 3,200 output tokens: 0.009 + 0.08.
      expect(byName.get('claude-opus-4-7')).toMatchObject({
        sessionCount: 2,
        totalTokens: 5000,
        cost: 0.089,
      });
      expect(byName.has('anthropic/claude-opus-4-7')).toBe(false);

      db.prepare(`DELETE FROM session_token_daily WHERE session_id IN ('cc-prefix-1', 'cc-prefix-2')`).run();
      db.prepare(`DELETE FROM messages WHERE session_id IN ('cc-prefix-1', 'cc-prefix-2')`).run();
      db.prepare(`DELETE FROM sessions WHERE id IN ('cc-prefix-1', 'cc-prefix-2')`).run();
    });

    it('counts and prices each model\'s own tokens when a session switches models', async () => {
      const db = getDatabase();
      const today = localDateKey(new Date());
      db.prepare(`
        INSERT INTO sessions (id, source, project, name, started_at, status, file_path)
        VALUES ('cc-switch', 'claude-code', 'project-alpha', 'Switch', ?, 'idle', '/tmp/cc-switch.jsonl')
      `).run(new Date().toISOString());
      // The latest message is Haiku: pricing all tokens at the latest model would price them as Haiku.
      db.prepare(`
        INSERT INTO messages (id, session_id, ordinal, role, content, model, timestamp)
        VALUES ('switch-1', 'cc-switch', 1, 'assistant', 'x', 'claude-haiku-5-5', ?)
      `).run(new Date().toISOString());
      const insertDaily = db.prepare(`
        INSERT INTO session_token_daily (session_id, source, project, usage_date, model, attribution, input_tokens, output_tokens, total_tokens)
        VALUES ('cc-switch', 'claude-code', 'project-alpha', ?, ?, 'message', ?, ?, ?)
      `);
      insertDaily.run(today, 'claude-opus-5-5', 1_000_000, 100_000, 1_100_000);
      insertDaily.run(today, 'claude-haiku-5-5', 10_000, 1_000, 11_000);

      try {
        const body = await (await app.request('/api/v1/overview/top-models?source=claude-code&window=today')).json();
        const opus = estimateModelCost('claude-opus-5-5', { inputTokens: 1_000_000, outputTokens: 100_000 }).cost!;
        const haiku = estimateModelCost('claude-haiku-5-5', { inputTokens: 10_000, outputTokens: 1_000 }).cost!;
        expect(body.models.map((m: { name: string; sessionCount: number; totalTokens: number; cost: number }) =>
          [m.name, m.sessionCount, m.totalTokens, m.cost])).toEqual([
          ['claude-opus-5-5', 1, 1_100_000, opus],
          ['claude-haiku-5-5', 1, 11_000, haiku],
        ]);
        const header = await (await app.request('/api/v1/overview/aggregates?source=claude-code&window=today')).json();
        expect(header.totalCost).toBeCloseTo(opus + haiku, 4);
      } finally {
        db.prepare("DELETE FROM session_token_daily WHERE session_id = 'cc-switch'").run();
        db.prepare("DELETE FROM messages WHERE session_id = 'cc-switch'").run();
        db.prepare("DELETE FROM sessions WHERE id = 'cc-switch'").run();
      }
    });

    it('counts the tokens used inside the period, like the header totals', async () => {
      const removeSession = insertLongSession(getDatabase());
      try {
        // Today: only the long session's tokens of today.
        const today = await (await app.request('/api/v1/overview/top-models?source=claude-code&window=today')).json();
        expect(today.models).toEqual([expect.objectContaining({
          name: 'claude-sonnet-4-20250514',
          sessionCount: 1,
          totalTokens: 999,
          sharePercent: 100,
        })]);
        const header = await (await app.request('/api/v1/overview/aggregates?source=claude-code&window=today')).json();
        expect(header.totalTokens).toBe(999);

        // 7D: cc-1 (18000) and the long session's day inside the period, not its first day.
        const week = await (await app.request('/api/v1/overview/top-models?source=claude-code&window=7d')).json();
        expect(week.models[0]).toMatchObject({ name: 'claude-sonnet-4-20250514', sessionCount: 2, totalTokens: 18999 });
      } finally {
        removeSession();
      }
    });

    it('sorts models by estimated cost when requested', async () => {
      const res = await app.request('/api/v1/overview/top-models?sortBy=cost');
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.models[0]).toMatchObject({
        name: 'claude-sonnet-4-20250514',
        cost: 0.174,
        pricingStatus: 'priced',
      });
    });

    it('filters blank and synthetic model placeholders from the ranking', async () => {
      const res = await app.request('/api/v1/overview/top-models');
      expect(res.status).toBe(200);
      const body = await res.json();

      const modelNames = body.models.map((model: { name: string }) => model.name);
      expect(modelNames).not.toContain('');
      expect(modelNames).not.toContain('<synthetic>');
    });

    it('filters by source', async () => {
      const res = await app.request('/api/v1/overview/top-models?source=claude-code');
      expect(res.status).toBe(200);
      const body = await res.json();

      // Only claude-sonnet for claude-code within 7d (cc-1); claude-test-model rows are excluded
      expect(body.models).toHaveLength(1);
      expect(body.models[0].name).toBe('claude-sonnet-4-20250514');
      expect(body.models[0].totalTokens).toBe(18000);
    });

    it('respects limit parameter', async () => {
      const res = await app.request('/api/v1/overview/top-models?limit=1');
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.models).toHaveLength(1);
    });

    it('caps limit at 50', async () => {
      const res = await app.request('/api/v1/overview/top-models?limit=999');
      expect(res.status).toBe(200);
      // Should still work — capped at 50
      const body = await res.json();
      expect(body.models.length).toBeLessThanOrEqual(50);
    });

    it('returns 400 for invalid source', async () => {
      const res = await app.request('/api/v1/overview/top-models?source=invalid');
      expect(res.status).toBe(400);
    });

    it('returns 400 for invalid sortBy', async () => {
      const res = await app.request('/api/v1/overview/top-models?sortBy=latency');
      expect(res.status).toBe(400);
    });
  });

  // ==========================================================================
  // Top Projects
  // ==========================================================================

  describe('GET /api/v1/overview/top-projects', () => {
    it('returns projects with token counts and rank weight', async () => {
      const res = await app.request('/api/v1/overview/top-projects');
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.projects.length).toBeGreaterThan(0);
      for (const p of body.projects) {
        expect(p).toHaveProperty('project');
        expect(p).toHaveProperty('sessionCount');
        expect(p).toHaveProperty('turnCount');
        expect(p).toHaveProperty('inputTokens');
        expect(p).toHaveProperty('outputTokens');
        expect(p).toHaveProperty('totalTokens');
        expect(p).toHaveProperty('rankWeight');
        expect(p).toHaveProperty('cost');
        expect(p).toHaveProperty('pricingStatus');
        expect(typeof p.rankWeight).toBe('number');
      }

      // Rank weights should sum to ~100
      const totalWeight = body.projects.reduce(
        (sum: number, p: { rankWeight: number }) => sum + p.rankWeight,
        0,
      );
      expect(totalWeight).toBeGreaterThanOrEqual(99);
      expect(totalWeight).toBeLessThanOrEqual(101);

      const byProject = new Map(body.projects.map((p: {
        project: string;
        cost: number | null;
        pricingStatus: string;
      }) => [p.project, p]));
      expect(byProject.get('project-alpha')).toMatchObject({
        cost: 0.174,
        pricingStatus: 'partial',
      });
      expect(byProject.get('project-beta')).toMatchObject({
        cost: null,
        pricingStatus: 'unknown',
      });
    });

    it('sorts projects by estimated cost when requested', async () => {
      const res = await app.request('/api/v1/overview/top-projects?sortBy=cost');
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.projects[0]).toMatchObject({
        project: 'project-alpha',
        cost: 0.174,
        pricingStatus: 'partial',
      });
    });

    it('filters by source', async () => {
      const res = await app.request('/api/v1/overview/top-projects?source=claude-code');
      expect(res.status).toBe(200);
      const body = await res.json();

      // claude-code has only alpha within 7d (cc-1); beta exists only in other sources
      const projectNames = body.projects.map((p: { project: string }) => p.project);
      expect(projectNames).toEqual(['project-alpha']);
    });

    it('counts the tokens and turns inside the period, like the header totals', async () => {
      const removeSession = insertLongSession(getDatabase());
      try {
        const today = await (await app.request('/api/v1/overview/top-projects?source=claude-code&window=today')).json();
        expect(today.projects).toEqual([expect.objectContaining({
          project: 'project-alpha',
          sessionCount: 1,
          turnCount: 1,
          totalTokens: 999,
          rankWeight: 100,
        })]);

        // 7D: cc-1 (18000 tokens, 10 turns) plus the long session's day and turn inside the period.
        const week = await (await app.request('/api/v1/overview/top-projects?source=claude-code&window=7d')).json();
        expect(week.projects[0]).toMatchObject({ project: 'project-alpha', sessionCount: 2, turnCount: 11, totalTokens: 18999 });
      } finally {
        removeSession();
      }
    });

    it('respects limit', async () => {
      const res = await app.request('/api/v1/overview/top-projects?limit=1');
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.projects).toHaveLength(1);
    });

    it('returns 400 for invalid source', async () => {
      const res = await app.request('/api/v1/overview/top-projects?source=invalid');
      expect(res.status).toBe(400);
    });

    it('returns 400 for invalid sortBy', async () => {
      const res = await app.request('/api/v1/overview/top-projects?sortBy=latency');
      expect(res.status).toBe(400);
    });
  });

  describe('edge cases', () => {
    it('returns 400 for invalid source across endpoints', async () => {
      const endpoints = [
        '/api/v1/overview/aggregates?source=bad',
        '/api/v1/overview/top-models?source=bad',
        '/api/v1/overview/top-projects?source=bad',
      ];

      for (const url of endpoints) {
        const res = await app.request(url);
        expect(res.status, `Expected 400 for ${url}`).toBe(400);
      }
    });

    it('returns zero counts (not null) for empty results', async () => {
      // Filter to claude-code with today window — no claude-code sessions today
      const res = await app.request('/api/v1/overview/aggregates?source=claude-code&window=today');
      expect(res.status).toBe(200);
      const body = await res.json();

      expect(body.sessionCount).toBe(0);
      expect(body.turnCount).toBe(0);
      expect(body.inputTokens).toBe(0);
      expect(body.outputTokens).toBe(0);
      expect(body.totalTokens).toBe(0);
    });

    it('returns empty arrays for endpoints with no matching data', async () => {
      // No claude-code sessions today
      const res = await app.request('/api/v1/overview/top-models?source=claude-code&window=today');
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.models).toEqual([]);
    });
  });
});
