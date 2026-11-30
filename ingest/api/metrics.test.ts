/**
 * Metrics route tests
 *
 * WHY: the Metrics tab reads this route. It must count only the sessions of
 * the asked profile, and refuse values it does not know.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const PROFILES = [
  { name: 'personal', root: '/home/u/.claude-personal/projects' },
  { name: 'org', root: '/home/u/.claude/projects' },
];
vi.mock('../config', () => ({ getConfig: () => ({ profiles: new Map([['claude-code', PROFILES]]) }) }));

import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { insertPhases, insertSeen } from '../db/metrics-log.js';
import type { AttentionMetricsResponse } from '../../types/overview.js';
import { metricsRoutes } from './metrics.js';

const dbPath = join(tmpdir(), `metrics-api-${randomUUID()}.db`);
// Local noon today, so the rows are in the window on every machine.
const noon = () => { const day = new Date(); day.setHours(12, 0, 0, 0); return day.getTime(); };
const iso = (minutes: number) => new Date(noon() + minutes * 60_000).toISOString();

beforeEach(() => {
  openDatabase({ path: dbPath });
  initSchema();
  const insert = getDatabase().prepare("INSERT INTO sessions (id, source, project, status, file_path) VALUES (?, 'claude-code', 'p', 'idle', ?)");
  insert.run('mine', '/home/u/.claude-personal/projects/-p/mine.jsonl');
  insert.run('org', '/home/u/.claude/projects/-p/org.jsonl');
  for (const id of ['mine', 'org']) {
    insertPhases(getDatabase(), [
      { sessionId: id, phase: 'turn_done', at: iso(0), since: iso(0) },
      { sessionId: id, phase: 'working', at: iso(60), since: iso(60) },
    ]);
  }
  insertSeen(getDatabase(), 'mine', iso(8));
  insertSeen(getDatabase(), 'org', iso(30));
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
});

const get = async (query = '') => {
  const res = await metricsRoutes.request(`/api/v1/overview/metrics${query}`);
  return { status: res.status, body: await res.json() as AttentionMetricsResponse & { error?: string } };
};

describe('GET /api/v1/overview/metrics', () => {
  it('counts the sessions of every profile, with the day as the last entry', async () => {
    const { status, body } = await get('?source=claude-code&window=today');
    expect(status).toBe(200);
    expect(body.totals.seen).toMatchObject({ count: 2, unfinished: 0, medianMs: 19 * 60_000, longestMs: 30 * 60_000 });
    expect(body.totals.mostUnseen).toBe(2);
    expect(body.days).toHaveLength(1);
  });

  it('counts only the sessions of the asked profile', async () => {
    const { body } = await get('?window=7d&profile=personal');
    expect(body.totals.seen).toMatchObject({ count: 1, medianMs: 8 * 60_000 });
    expect(body.days).toHaveLength(7);
    expect(body.days.at(-1)!.seen.count).toBe(1);
  });

  it('refuses a bad source, window and profile', async () => {
    expect((await get('?source=other')).status).toBe(400);
    expect((await get('?window=90d')).status).toBe(400);
    expect((await get('?profile=nope')).body.error).toBe('Unknown profile parameter');
  });
});
