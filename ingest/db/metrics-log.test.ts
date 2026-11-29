/**
 * Metrics log storage tests
 *
 * WHY: the recorder starts from readLastPhases after each restart. A wrong
 * last row gives a phase twice, or none.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import { rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { closeDatabase, getDatabase, initSchema, openDatabase } from './index.js';
import { insertPhases, insertSeen, readLastPhases, type PhaseRow } from './metrics-log.js';

const dbPath = join(tmpdir(), `metrics-log-${randomUUID()}.db`);

beforeEach(() => {
  openDatabase({ path: dbPath });
  initSchema();
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
});

const row = (sessionId: string, phase: PhaseRow['phase'], at: string, since: string | null = null): PhaseRow => ({ sessionId, phase, at, since });

describe('metrics log', () => {
  it('reads the last phase of each session, and a gone row only when it is recent', () => {
    const db = getDatabase();
    insertPhases(db, [
      row('a', 'working', '2026-11-29T10:00:00.000Z'),
      row('a', 'turn_done', '2026-11-29T10:05:00.000Z', '2026-11-29T10:05:00.000Z'),
      row('old', 'gone', '2026-11-27T10:00:00.000Z'),
      row('new', 'gone', '2026-11-29T09:00:00.000Z'),
    ]);
    const last = readLastPhases(db, '2026-11-28T10:00:00.000Z');
    expect([...last.keys()].sort()).toEqual(['a', 'new']);
    expect(last.get('a')).toEqual(row('a', 'turn_done', '2026-11-29T10:05:00.000Z', '2026-11-29T10:05:00.000Z'));
  });

  it('adds a look at a session page', () => {
    insertSeen(getDatabase(), 'a', '2026-11-29T10:06:00.000Z');
    expect(getDatabase().prepare('SELECT session_id, at FROM session_seen').all()).toEqual([
      { session_id: 'a', at: '2026-11-29T10:06:00.000Z' },
    ]);
  });
});
