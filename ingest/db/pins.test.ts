/**
 * Mission pins tests (storage)
 *
 * WHY: a pin keeps sessions from retention and keeps their transcript. It
 * must hold the whole named mission in its profile (not one session), follow
 * the mission to its newest session, and come off for the same mission
 * from any of its sessions.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmSync } from 'fs';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { closeDatabase, getDatabase, initSchema, openDatabase } from './index.js';
import { isPinnedFile, listPins, missionOfSession, movePinsToNewest, pinSession, pinnedSessionIds, unpinSession } from './pins.js';

const profileOf = (filePath: string) => (filePath.startsWith('/org/') ? 'org' : 'personal');
let dbPath: string;

beforeEach(() => {
  dbPath = join(tmpdir(), `pins-${randomUUID()}.db`);
  openDatabase({ path: dbPath });
  initSchema();
  const insert = getDatabase().prepare(`INSERT INTO sessions (id, source, project, name, user_named, status, file_path, file_mtime, relationship_type)
    VALUES (?, 'claude-code', 'p', ?, ?, 'idle', ?, ?, ?)`);
  insert.run('app-1', 'app', 1, '/me/app-1.jsonl', '2026-11-01T00:00:00.000Z', 'root');
  insert.run('app-2', 'app', 1, '/me/app-2.jsonl', '2026-11-20T00:00:00.000Z', 'root');
  insert.run('org-app', 'app', 1, '/org/org-app.jsonl', '2026-11-21T00:00:00.000Z', 'root');
  insert.run('worker', 'app', 1, '/me/app-2/subagents/w.jsonl', '2026-11-22T00:00:00.000Z', 'subagent');
  insert.run('titled', 'Fix the test', 0, '/me/titled.jsonl', '2026-11-20T00:00:00.000Z', 'root');
});

afterEach(() => {
  closeDatabase();
  for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
});

describe('missionOfSession', () => {
  it('is the profile and name of a named session, and the session alone when not named', () => {
    expect(missionOfSession({ id: 'a', name: 'app', user_named: 1, file_path: '/me/a.jsonl' }, profileOf))
      .toEqual({ key: 'personal\napp', profile: 'personal', name: 'app' });
    expect(missionOfSession({ id: 't', name: 'Fix', user_named: 0, file_path: '/me/t.jsonl' }, profileOf))
      .toEqual({ key: 't', profile: 'personal', name: '' });
  });
});

describe('pins', () => {
  it('pins the named mission in its profile: every root session of the name, not the other profile', () => {
    const pin = pinSession(getDatabase(), 'app-2', profileOf, new Date('2026-11-25T00:00:00.000Z'));
    expect(pin).toEqual({ key: 'personal\napp', profile: 'personal', name: 'app', sessionId: 'app-2', filePath: '/me/app-2.jsonl', pinnedAt: '2026-11-25T00:00:00.000Z' });
    expect([...pinnedSessionIds(getDatabase(), profileOf)].sort()).toEqual(['app-1', 'app-2']);
  });

  it('pins an unnamed session alone, keeps the first pin time, and is null for an unknown session', () => {
    const db = getDatabase();
    pinSession(db, 'titled', profileOf, new Date('2026-11-25T00:00:00.000Z'));
    pinSession(db, 'titled', profileOf, new Date('2026-11-26T00:00:00.000Z'));
    expect(listPins(db)).toEqual([expect.objectContaining({ key: 'titled', sessionId: 'titled', pinnedAt: '2026-11-25T00:00:00.000Z' })]);
    expect(pinSession(db, 'nope', profileOf)).toBeNull();
  });

  it('unpins the mission from any of its sessions, and by id when the index lost the session', () => {
    const db = getDatabase();
    pinSession(db, 'app-2', profileOf);
    expect(unpinSession(db, 'app-1', profileOf).map((pin) => pin.key)).toEqual(['personal\napp']);
    expect(listPins(db)).toEqual([]);

    pinSession(db, 'titled', profileOf);
    db.prepare("DELETE FROM sessions WHERE id = 'titled'").run();
    expect(unpinSession(db, 'titled', profileOf)).toHaveLength(1);
  });

  it('knows the transcript file of a pin', () => {
    const db = getDatabase();
    pinSession(db, 'app-2', profileOf);
    expect(isPinnedFile(db, '/me/app-2.jsonl')).toBe(true);
    expect(isPinnedFile(db, '/me/app-1.jsonl')).toBe(false);
  });

  it('moves a pin to the newest session of its mission', () => {
    const db = getDatabase();
    pinSession(db, 'app-1', profileOf);
    expect(movePinsToNewest(db, profileOf)[0]).toMatchObject({ sessionId: 'app-2', filePath: '/me/app-2.jsonl' });
    expect(listPins(db)[0].sessionId).toBe('app-2');
  });
});
