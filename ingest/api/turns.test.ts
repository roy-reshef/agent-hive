/**
 * Turns API Tests
 *
 * Covers GET /api/v1/sessions/:id/turns with an isolated SQLite database.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { Hono } from 'hono';
import { openDatabase, closeDatabase, initSchema, getDatabase } from '../db/index.js';
import { turnsRoutes } from './turns.js';

describe('GET /api/v1/sessions/:id/turns order', () => {
  // WHY: the replay shows the newest turn first, so order=desc must page from
  // the newest turn; the default stays oldest first.
  let orderDbPath: string;

  beforeAll(() => {
    orderDbPath = join(tmpdir(), `turns-order-test-${randomUUID()}.db`);
    openDatabase({ path: orderDbPath });
    initSchema();
    const db = getDatabase();
    db.prepare(`
      INSERT INTO sessions (id, source, project, started_at, status, file_path)
      VALUES ('three-turns', 'claude-code', 'p', '2024-01-01T00:00:00Z', 'idle', '/tmp/three-turns.jsonl')
    `).run();
    const msg = db.prepare(`
      INSERT INTO messages (id, session_id, ordinal, role, content, turn_index, timestamp)
      VALUES (?, 'three-turns', ?, 'user', ?, ?, ?)
    `);
    for (let i = 0; i < 3; i++) msg.run(`three-${i}`, i, `prompt ${i}`, i, `2024-01-01T00:0${i}:00Z`);
  });

  afterAll(() => {
    closeDatabase();
    for (const suffix of ['', '-shm', '-wal']) rmSync(`${orderDbPath}${suffix}`, { force: true });
  });

  async function getTurns(query: string) {
    const app = new Hono();
    app.route('/', turnsRoutes);
    const res = await app.request(`/api/v1/sessions/three-turns/turns?${query}`);
    return { status: res.status, body: await res.json() };
  }

  it('pages from the first turn by default and from the newest with order=desc', async () => {
    const asc = await getTurns('limit=2');
    expect(asc.body.turns.map((t: { index: number }) => t.index)).toEqual([0, 1]);

    const desc = await getTurns('limit=2&order=desc');
    expect(desc.body.turns.map((t: { index: number }) => t.index)).toEqual([2, 1]);
    expect(desc.body.pagination).toMatchObject({ total: 3, offset: 0, hasMore: true });

    const older = await getTurns('offset=2&limit=2&order=desc');
    expect(older.body.turns.map((t: { index: number }) => t.index)).toEqual([0]);
    expect(older.body.pagination.hasMore).toBe(false);
  });

  it('rejects an unknown order with 400', async () => {
    expect((await getTurns('order=sideways')).status).toBe(400);
  });
});
