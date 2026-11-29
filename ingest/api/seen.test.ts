/**
 * Seen route tests
 *
 * WHY: each look is a row of the metrics log. The route must refuse a bad
 * id and an unknown session, and log a look with ingest's own time.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import { rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { seenRoutes } from './seen.js';

const ID = '11111111-2222-4333-8444-555555555555';
const dbPath = join(tmpdir(), `seen-api-${randomUUID()}.db`);

beforeEach(() => {
  openDatabase({ path: dbPath });
  initSchema();
  getDatabase().prepare(`INSERT INTO sessions (id, source, project, status, file_path)
    VALUES (?, 'claude-code', 'p', 'idle', '/x/s.jsonl')`).run(ID);
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
});

const post = (id: string, query = '') => seenRoutes.request(`/api/v1/sessions/${id}/seen${query}`, { method: 'POST' });

describe('POST /api/v1/sessions/:id/seen', () => {
  it('logs a look at a known session with ingest time', async () => {
    const res = await post(ID, '?source=claude-code');
    expect(res.status).toBe(200);
    const { seenAt } = await res.json() as { seenAt: string };
    expect(Number.isNaN(Date.parse(seenAt))).toBe(false);
    expect(getDatabase().prepare('SELECT session_id, at FROM session_seen').all()).toEqual([{ session_id: ID, at: seenAt }]);
  });

  it('refuses a bad id and an unknown session, and logs nothing', async () => {
    expect((await post('bad id!')).status).toBe(400);
    expect((await post('99999999-2222-4333-8444-555555555555')).status).toBe(404);
    expect(getDatabase().prepare('SELECT COUNT(*) AS n FROM session_seen').get()).toEqual({ n: 0 });
  });
});
