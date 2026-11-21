/**
 * Sync event tests
 *
 * WHY: the frontend refetches its session lists on every sync_complete. A
 * watcher sync that changed nothing must not send one.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const root = mkdtempSync(join(tmpdir(), 'sync-events-'));

vi.mock('../config', () => ({
  getConfig: () => ({ toolDirs: new Map([['claude-code', [root]]]), profiles: new Map() }),
}));

import { openDatabase, closeDatabase, initSchema } from '../db/index.js';
import { sseManager } from '../src/sse.js';
import { syncPaths } from './index.js';

describe('syncPaths sync_complete event', () => {
  const file = join(root, '-proj', 'basic.jsonl');

  beforeAll(() => {
    mkdirSync(join(root, '-proj'), { recursive: true });
    copyFileSync(join(__dirname, '../../tests/fixtures/claude/basic-session.jsonl'), file);
    openDatabase({ path: join(root, 'test.db') });
    initSchema();
  });

  afterAll(() => {
    closeDatabase();
    rmSync(root, { recursive: true, force: true });
  });

  it('is sent when the sync wrote rows, and not when nothing changed', async () => {
    const emit = vi.spyOn(sseManager, 'emit');

    const first = await syncPaths('claude-code', [file]);
    expect(first.sessionsInserted).toBe(1);
    expect(emit.mock.calls.filter(([event]) => event === 'sync_complete')).toHaveLength(1);

    emit.mockClear();
    const second = await syncPaths('claude-code', [file]);
    expect(second.sessionsInserted + second.sessionsUpdated).toBe(0);
    expect(emit.mock.calls.filter(([event]) => event === 'sync_complete')).toHaveLength(0);
  });
});
