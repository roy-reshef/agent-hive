/**
 * Profile filter tests
 *
 * WHY: one DB holds the sessions of every profile (for example a personal and
 * an org Claude Code account). The `profile` query param must keep only the
 * sessions whose file is under that profile's root, on every endpoint the
 * dashboard reads.
 */

import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { Hono } from 'hono';

const PROFILES = [
  { name: 'personal', root: '/home/u/.claude-personal/projects' },
  { name: 'org', root: '/home/u/.claude/projects' },
];

vi.mock('../config', () => ({
  getConfig: () => ({ profiles: new Map([['claude-code', PROFILES]]) }),
}));

import { openDatabase, closeDatabase, initSchema, getDatabase } from '../db/index.js';
import { profileFilter, profileOfPath, profilesRoutes } from './profiles.js';
import { sessionsRoutes } from './sessions.js';
import { overviewRoutes } from './overview.js';

describe('profileOfPath', () => {
  it('returns the profile whose root contains the file', () => {
    expect(profileOfPath('/home/u/.claude-personal/projects/-a/1.jsonl', PROFILES)).toBe('personal');
    expect(profileOfPath('/home/u/.claude/projects/-a/2.jsonl', PROFILES)).toBe('org');
  });

  it('does not match a sibling dir that only shares a name prefix', () => {
    expect(profileOfPath('/home/u/.claude/projects-old/3.jsonl', PROFILES)).toBeUndefined();
  });

  it('prefers the longest (nested) root', () => {
    const nested = [{ name: 'outer', root: '/data' }, { name: 'inner', root: '/data/inner' }];
    expect(profileOfPath('/data/inner/x.jsonl', nested)).toBe('inner');
    expect(profileOfPath('/data/x.jsonl', nested)).toBe('outer');
  });

  it('returns undefined without a path', () => {
    expect(profileOfPath(null, PROFILES)).toBeUndefined();
  });
});

describe('profileFilter', () => {
  it('returns null when no profile is asked for', () => {
    expect(profileFilter(undefined, 's.id', PROFILES)).toBeNull();
    expect(profileFilter('', 's.id', PROFILES)).toBeNull();
  });

  it("returns 'unknown' for a name that is not configured", () => {
    expect(profileFilter('nope', 's.id', PROFILES)).toBe('unknown');
  });

  it('matches the root with a trailing slash, on the given session id column', () => {
    expect(profileFilter('org', 'std.session_id', PROFILES)).toEqual({
      sql: 'std.session_id IN (SELECT id FROM sessions WHERE instr(file_path, ?) = 1)',
      params: ['/home/u/.claude/projects/'],
    });
  });
});

describe('profile param on the API', () => {
  let dbPath: string;
  const app = new Hono();
  app.route('/', profilesRoutes);
  app.route('/', sessionsRoutes);
  app.route('/', overviewRoutes);

  beforeAll(() => {
    dbPath = join(tmpdir(), `profiles-test-${randomUUID()}.db`);
    openDatabase({ path: dbPath });
    initSchema();
    const db = getDatabase();
    const insert = db.prepare(`
      INSERT INTO sessions (id, source, project, started_at, status, file_path, user_message_count, total_input_tokens)
      VALUES (?, 'claude-code', ?, datetime('now'), 'idle', ?, 1, ?)
    `);
    insert.run('p1', 'alpha', '/home/u/.claude-personal/projects/-alpha/p1.jsonl', 100);
    insert.run('p2', 'beta', '/home/u/.claude-personal/projects/-beta/p2.jsonl', 200);
    insert.run('o1', 'gamma', '/home/u/.claude/projects/-gamma/o1.jsonl', 400);
    // One user message each: the overview counts sessions with activity.
    const msg = db.prepare("INSERT INTO messages (id, session_id, ordinal, role, content, timestamp) VALUES (?, ?, 1, 'user', 'x', ?)");
    for (const id of ['p1', 'p2', 'o1']) msg.run(`m-${id}`, id, new Date().toISOString());
    db.exec(`
      INSERT INTO session_token_daily (session_id, source, project, usage_date, attribution, input_tokens, total_tokens)
      SELECT id, source, project, date('now', 'localtime'), 'session', total_input_tokens, total_input_tokens FROM sessions
    `);
  });

  afterAll(() => {
    closeDatabase();
    for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
  });

  async function get<T>(url: string): Promise<{ status: number; body: T }> {
    const res = await app.request(url);
    return { status: res.status, body: await res.json() as T };
  }

  it('lists the profile names once each', async () => {
    const { body } = await get<{ profiles: Array<{ name: string }> }>('/api/v1/profiles');
    expect(body.profiles).toEqual([{ name: 'personal' }, { name: 'org' }]);
  });

  it('filters the sessions list and tags each row with its profile', async () => {
    const { body } = await get<{ sessions: Array<{ id: string; profile?: string }> }>(
      '/api/v1/sessions?profile=personal',
    );
    expect(body.sessions.map((s) => [s.id, s.profile]).sort()).toEqual([['p1', 'personal'], ['p2', 'personal']]);

    const all = await get<{ sessions: Array<{ id: string; profile?: string }> }>('/api/v1/sessions');
    expect(all.body.sessions.find((s) => s.id === 'o1')?.profile).toBe('org');
  });

  it('filters the overview aggregates and daily tokens', async () => {
    const agg = await get<{ sessionCount: number; inputTokens: number }>('/api/v1/overview/aggregates?window=7d&profile=org');
    expect(agg.body).toMatchObject({ sessionCount: 1, inputTokens: 400 });

    const daily = await get<{ days: Array<{ inputTokens: number }> }>('/api/v1/overview/daily-tokens?days=1&profile=personal');
    expect(daily.body.days.reduce((sum, d) => sum + d.inputTokens, 0)).toBe(300);
  });

  it('filters top projects', async () => {
    const top = await get<{ projects: Array<{ project: string }> }>('/api/v1/overview/top-projects?window=7d&profile=org');
    expect(top.body.projects.map((p) => p.project)).toEqual(['gamma']);
  });

  it('rejects an unknown profile with 400', async () => {
    for (const url of ['/api/v1/sessions?profile=nope', '/api/v1/overview/aggregates?profile=nope', '/api/v1/overview/top-models?profile=nope']) {
      expect((await get(url)).status).toBe(400);
    }
  });
});
