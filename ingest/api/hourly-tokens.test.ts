/**
 * Hourly token usage tests (GET /api/v1/overview/hourly-tokens)
 *
 * WHY: the Today chart needs token usage per hour. The endpoint buckets
 * today's messages by local hour from their own token usage. These tests check
 * the bucketing, the zero-filled hours, skipped rows and the filters.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { openDatabase, closeDatabase, initSchema, getDatabase } from '../db/index.js';
import { overviewRoutes } from './overview.js';

interface HourlyResponse {
  date: string;
  hours: Array<{ hour: number; sessionCount: number; inputTokens: number; totalTokens: number }>;
}

/** Local time today at hour:minute, as an ISO string (what Claude Code writes). */
function todayAt(hour: number, minute: number): string {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute).toISOString();
}

describe('GET /api/v1/overview/hourly-tokens', () => {
  let dbPath: string;
  const currentHour = new Date().getHours();

  beforeAll(() => {
    dbPath = join(tmpdir(), `hourly-tokens-test-${randomUUID()}.db`);
    openDatabase({ path: dbPath });
    initSchema();
    const db = getDatabase();
    db.prepare(`
      INSERT INTO sessions (id, source, project, started_at, status, file_path)
      VALUES (?, 'claude-code', 'p', ?, 'idle', ?)
    `).run('s1', todayAt(0, 1), '/tmp/s1.jsonl');
    const insert = db.prepare(`
      INSERT INTO messages (id, session_id, ordinal, role, content, timestamp, token_usage_json)
      VALUES (?, 's1', ?, 'assistant', '', ?, ?)
    `);
    const usage = (input: number, output: number, total?: number) =>
      JSON.stringify({ inputTokens: input, outputTokens: output, cacheReadTokens: 0, cacheWriteTokens: 0, ...(total ? { totalTokens: total } : {}) });
    insert.run('m1', 1, todayAt(0, 10), usage(10, 20, 30));
    insert.run('m2', 2, todayAt(0, 50), usage(5, 5));           // no totalTokens: summed from parts
    insert.run('m3', 3, todayAt(currentHour, 0), usage(100, 0, 100));
    insert.run('m4', 4, todayAt(0, 20), '');                     // empty usage: skipped
    insert.run('m5', 5, '2000-01-01T10:00:00.000Z', usage(999, 0, 999)); // not today: skipped
  });

  afterAll(() => {
    closeDatabase();
    for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
  });

  async function get(query = ''): Promise<{ status: number; body: HourlyResponse }> {
    const res = await overviewRoutes.request(`/api/v1/overview/hourly-tokens${query}`);
    return { status: res.status, body: (await res.json()) as HourlyResponse };
  }

  it('returns hours 0 to the current hour, zero-filled', async () => {
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body.hours.map((h) => h.hour)).toEqual(Array.from({ length: currentHour + 1 }, (_, i) => i));
  });

  it('sums each hour from message token usage', async () => {
    const { body } = await get('?source=claude-code');
    const total = body.hours.reduce((sum, h) => sum + h.totalTokens, 0);
    expect(total).toBe(30 + 10 + 100);
    if (currentHour === 0) {
      expect(body.hours[0].totalTokens).toBe(140);
    } else {
      expect(body.hours[0]).toMatchObject({ totalTokens: 40, inputTokens: 15, sessionCount: 1 });
      expect(body.hours[currentHour].totalTokens).toBe(100);
    }
  });

  it('rejects an unknown source with 400', async () => {
    expect((await get('?source=nope')).status).toBe(400);
  });
});
