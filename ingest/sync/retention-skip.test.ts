/**
 * Sync skips files outside retention
 *
 * WHY: retention deletes idle sessions. When their files still exist, the
 * next full scan must not index them again, or retention and sync would undo
 * each other every 15 minutes.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const root = mkdtempSync(join(tmpdir(), 'retention-skip-'));

vi.mock('../config', () => ({
  getConfig: () => ({ toolDirs: new Map([['claude-code', [root]]]), profiles: new Map(), retentionDays: 30 }),
}));

import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { syncPaths } from './index.js';

describe('sync and retention', () => {
  const file = join(root, '-proj', 'old.jsonl');
  const fixture = join(__dirname, '../../tests/fixtures/claude/basic-session.jsonl');

  beforeAll(() => {
    mkdirSync(join(root, '-proj'), { recursive: true });
    openDatabase({ path: join(root, 'test.db') });
    initSchema();
  });

  afterAll(() => {
    closeDatabase();
    rmSync(root, { recursive: true, force: true });
  });

  it('does not index a file untouched for longer than the retention period', async () => {
    copyFileSync(fixture, file);
    const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    utimesSync(file, fortyDaysAgo, fortyDaysAgo);

    const result = await syncPaths('claude-code', [file]);

    expect(result.sessionsInserted).toBe(0);
    expect(getDatabase().prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
  });

  it('indexes an old file that a pin names, so a rebuild keeps the pinned mission', async () => {
    const pinned = join(root, '-proj', 'pinned.jsonl');
    copyFileSync(fixture, pinned);
    const fortyDaysAgo = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    utimesSync(pinned, fortyDaysAgo, fortyDaysAgo);
    getDatabase().prepare(`INSERT INTO mission_pins (pin_key, profile, name, session_id, file_path, pinned_at)
      VALUES ('p', '', '', 'pinned', ?, '2026-11-01T00:00:00.000Z')`).run(pinned);

    const result = await syncPaths('claude-code', [pinned]);

    expect(result.sessionsInserted).toBe(1);
    getDatabase().prepare('DELETE FROM sessions').run();
  });

  it('indexes it again once it is written to', async () => {
    appendFileSync(file, '\n');

    const result = await syncPaths('claude-code', [file]);

    expect(result.sessionsInserted).toBe(1);
  });
});
