/**
 * Live Session Status Tests
 *
 * WHY: Claude Code writes no "session ended" record, so a session counts as
 * live (status 'active') only while its last activity is recent. These tests
 * cover the rule itself and the API paths that apply it: the list filter
 * and the row status.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { Hono } from 'hono';
import { openDatabase, closeDatabase, initSchema, getDatabase } from '../db/index.js';
import {
  LIVE_WINDOW_MS,
  deriveSessionStatus,
  liveThresholdIso,
  sessionsRoutes,
} from './sessions.js';
import { overviewRoutes } from './overview.js';

const NOW = Date.parse('2026-11-09T12:00:00.000Z');
const iso = (msBeforeNow: number) => new Date(NOW - msBeforeNow).toISOString();

describe('liveThresholdIso', () => {
  it('is LIVE_WINDOW_MS before now', () => {
    expect(liveThresholdIso(NOW)).toBe(new Date(NOW - LIVE_WINDOW_MS).toISOString());
  });
});

describe('deriveSessionStatus', () => {
  it('is active when the last activity is inside the live window', () => {
    expect(deriveSessionStatus('idle', iso(60_000), NOW)).toBe('active');
  });

  it('is idle when the last activity is older than the live window', () => {
    expect(deriveSessionStatus('idle', iso(LIVE_WINDOW_MS + 1), NOW)).toBe('idle');
  });

  it('turns a stale stored active into idle', () => {
    expect(deriveSessionStatus('active', iso(LIVE_WINDOW_MS * 3), NOW)).toBe('idle');
  });

  it('is idle when there is no activity timestamp', () => {
    expect(deriveSessionStatus('active', '', NOW)).toBe('idle');
    expect(deriveSessionStatus('idle', null, NOW)).toBe('idle');
  });

  it('keeps error and aborted as stored, even when recent', () => {
    expect(deriveSessionStatus('error', iso(1_000), NOW)).toBe('error');
    expect(deriveSessionStatus('aborted', iso(1_000), NOW)).toBe('aborted');
  });
});

describe('live status in the sessions and overview APIs', () => {
  let dbPath: string;

  /** Insert a session whose newest activity (ended_at and file_mtime) is `lastActivity`. */
  function insertSession(id: string, status: string, lastActivity: string): void {
    getDatabase().prepare(`
      INSERT INTO sessions (id, source, project, started_at, ended_at, file_mtime, status, file_path)
      VALUES (?, 'claude-code', 'p', '2024-01-01T00:00:00.000Z', ?, ?, ?, ?)
    `).run(id, lastActivity, lastActivity, status, `/tmp/${id}.jsonl`);
  }

  function createApp(): Hono {
    const app = new Hono();
    app.route('/', sessionsRoutes);
    app.route('/', overviewRoutes);
    return app;
  }

  async function listIds(query: string): Promise<string[]> {
    const res = await createApp().request(`/api/v1/sessions?${query}`);
    const body = await res.json() as { sessions: Array<{ id: string }> };
    return body.sessions.map((s) => s.id).sort();
  }

  beforeAll(() => {
    dbPath = join(tmpdir(), `live-status-test-${randomUUID()}.db`);
    openDatabase({ path: dbPath });
    initSchema();
    // Real clock here: the API reads Date.now().
    const recent = new Date(Date.now() - 60_000).toISOString();
    const old = new Date(Date.now() - LIVE_WINDOW_MS * 3).toISOString();
    insertSession('recent-idle', 'idle', recent);
    insertSession('old-idle', 'idle', old);
    insertSession('old-active', 'active', old);
    insertSession('recent-error', 'error', recent);
  });

  afterAll(() => {
    closeDatabase();
    rmSync(dbPath, { force: true });
    rmSync(`${dbPath}-shm`, { force: true });
    rmSync(`${dbPath}-wal`, { force: true });
  });

  it('status=active returns only sessions with recent activity', async () => {
    expect(await listIds('status=active')).toEqual(['recent-idle']);
  });

  it('status=idle returns the stale sessions, including a stale stored active', async () => {
    expect(await listIds('status=idle')).toEqual(['old-active', 'old-idle']);
  });

  it('reports the derived status on each row', async () => {
    const res = await createApp().request('/api/v1/sessions');
    const body = await res.json() as { sessions: Array<{ id: string; status: string }> };
    const byId = Object.fromEntries(body.sessions.map((s) => [s.id, s.status]));

    expect(byId).toEqual({
      'recent-idle': 'active',
      'old-idle': 'idle',
      'old-active': 'idle',
      'recent-error': 'error',
    });
  });
});
