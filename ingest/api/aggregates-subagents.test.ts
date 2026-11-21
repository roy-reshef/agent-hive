/**
 * Overview aggregates: main sessions and subagents are counted apart.
 *
 * WHY: each subagent is its own transcript with one turn (its task prompt).
 * Counting them as sessions made one session with 22 helpers look like 23
 * sessions, and added 22 turns nobody typed.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { openDatabase, closeDatabase, initSchema, getDatabase } from '../db/index.js';
import { overviewRoutes } from './overview.js';

describe('GET /api/v1/overview/aggregates: sessions vs subagents', () => {
  let dbPath: string;

  beforeAll(() => {
    dbPath = join(tmpdir(), `aggregates-subagents-${randomUUID()}.db`);
    openDatabase({ path: dbPath });
    initSchema();
    const insert = getDatabase().prepare(`
      INSERT INTO sessions (id, source, project, started_at, status, file_path, user_message_count, relationship_type, parent_session_id)
      VALUES (?, 'claude-code', 'p', datetime('now'), 'idle', ?, ?, ?, ?)
    `);
    insert.run('main-1', '/tmp/main-1.jsonl', 12, 'root', null);
    insert.run('main-2', '/tmp/main-2.jsonl', 3, null, null);
    for (let i = 0; i < 4; i++) insert.run(`sub-${i}`, `/tmp/main-1/subagents/${i}.jsonl`, 1, 'subagent', 'main-1');
    // Turns are user messages sent in the window.
    const msg = getDatabase().prepare("INSERT INTO messages (id, session_id, ordinal, role, content, timestamp) VALUES (?, ?, ?, 'user', 'x', ?)");
    const now = new Date().toISOString();
    for (let i = 0; i < 12; i++) msg.run(`m1-${i}`, 'main-1', i, now);
    for (let i = 0; i < 3; i++) msg.run(`m2-${i}`, 'main-2', i, now);
    for (let i = 0; i < 4; i++) msg.run(`s-${i}`, `sub-${i}`, 0, now);
    // An old session with no message in the window does not count.
    insert.run('old', '/tmp/old.jsonl', 5, 'root', null);
    msg.run('old-1', 'old', 0, '2000-01-01T00:00:00.000Z');
    // A session that started long ago but got a message now counts.
    getDatabase().prepare(`
      INSERT INTO sessions (id, source, project, started_at, status, file_path, user_message_count, relationship_type)
      VALUES ('resumed', 'claude-code', 'q', '2000-01-01T00:00:00.000Z', 'idle', '/tmp/resumed.jsonl', 40, 'root')
    `).run();
    msg.run('r-old', 'resumed', 0, '2000-01-01T00:00:00.000Z');
    msg.run('r-new', 'resumed', 1, now);
  });

  afterAll(() => {
    closeDatabase();
    for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
  });

  it('counts sessions active in the window and their turns, with subagents apart', async () => {
    const res = await overviewRoutes.request('/api/v1/overview/aggregates?window=7d');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      sessionCount: 3,
      subagentCount: 4,
      turnCount: 16,
      subagentTurnCount: 4,
      projectCount: 2,
    });
  });
});
