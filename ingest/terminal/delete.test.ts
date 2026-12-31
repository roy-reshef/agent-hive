/**
 * Delete session tests (rules and files)
 *
 * WHY: the Delete button deletes files on the user's machine. It must refuse
 * while another claude may write the session, delete only inside the
 * profile, delete every file of the session and of its subagents, and leave
 * the files of other sessions in place.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { closeDatabase, getDatabase, initSchema, openDatabase } from '../db/index.js';
import { deleteRefusal, deleteSession, sessionPaths, type DeleteFacts } from './delete.js';

const ROW = { filePath: '/c/projects/p/s-1.jsonl', relationshipType: 'root', updatedAt: '2026-12-31T10:00:00.000Z' };
const FACTS: DeleteFacts = { row: ROW, configDir: '/c', checkLive: true, exited: false, liveSinceIso: '2026-12-31T11:00:00.000Z' };

describe('deleteRefusal', () => {
  it('lets an idle session go', () => {
    expect(deleteRefusal(FACTS)).toBeNull();
  });

  it('refuses an unknown session, a subagent, and a session of no served profile', () => {
    expect(deleteRefusal({ ...FACTS, row: undefined })?.status).toBe(404);
    expect(deleteRefusal({ ...FACTS, row: { ...ROW, relationshipType: 'subagent' } })?.status).toBe(400);
    expect(deleteRefusal({ ...FACTS, configDir: null })?.status).toBe(409);
  });

  it('refuses a recent session that did not exit, unless a claude of agenthive tmux runs it', () => {
    const recent = { ...FACTS, liveSinceIso: '2026-12-31T09:00:00.000Z' };
    expect(deleteRefusal(recent)?.error).toMatch(/^A claude outside agenthive tmux may still write this session/);
    expect(deleteRefusal({ ...recent, exited: true })).toBeNull();
    expect(deleteRefusal({ ...recent, checkLive: false })).toBeNull();
  });
});

describe('sessionPaths', () => {
  it('gives the transcripts, the session folder, the rewind history and the session env', () => {
    const files = ['/c/projects/p/s-1.jsonl', '/c/projects/p/s-1/subagents/agent-a.jsonl'];
    expect(sessionPaths('s-1', files, '/c')).toEqual([
      ...files,
      '/c/projects/p/s-1',
      '/c/file-history/s-1',
      '/c/session-env/s-1',
    ]);
  });

  it('never gives a path outside the profile, or one built from a bad id', () => {
    expect(sessionPaths('s-1', ['/etc/s-1.jsonl'], '/c')).toEqual(['/c/file-history/s-1', '/c/session-env/s-1']);
    expect(sessionPaths('../x', ['/c/projects/p/x.jsonl'], '/c')).toEqual([]);
  });
});

describe('deleteSession', () => {
  let dir: string;
  let dbPath: string;

  // A DB file right in the temp dir: openDatabase makes its folder without waiting.
  beforeEach(() => {
    dir = join(tmpdir(), `delete-${randomUUID()}`);
    dbPath = join(tmpdir(), `delete-${randomUUID()}.db`);
    openDatabase({ path: dbPath });
    initSchema();
  });

  afterEach(() => {
    closeDatabase();
    rmSync(dir, { recursive: true, force: true });
    for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
  });

  /** A file with some text, in new folders. */
  function put(file: string): string {
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, 'x');
    return file;
  }

  it('deletes the files of the session and its subagents, its rows and its pin copy; others stay', () => {
    const config = join(dir, 'cfg');
    const project = join(config, 'projects', 'p');
    const main = put(join(project, 'root-1.jsonl'));
    const sub = put(join(project, 'root-1', 'subagents', 'agent-a.jsonl'));
    const history = put(join(config, 'file-history', 'root-1', 'v1'));
    const env = put(join(config, 'session-env', 'root-1', 'e'));
    const other = put(join(project, 'other-1.jsonl'));
    const copies = join(dir, 'data', 'pinned');
    const copy = put(join(copies, 'root-1', 'root-1.jsonl'));
    const db = getDatabase();
    const insert = db.prepare(`INSERT INTO sessions (id, source, project, status, file_path, root_session_id, relationship_type)
      VALUES (?, 'claude-code', 'p', 'idle', ?, ?, ?)`);
    insert.run('root-1', main, null, 'root');
    insert.run('sub-1', sub, 'root-1', 'subagent');
    insert.run('other-1', other, null, 'root');
    db.prepare("INSERT INTO mission_pins (pin_key, profile, name, session_id, file_path, pinned_at) VALUES ('root-1', 'personal', 'n', 'root-1', ?, '2026-12-01')")
      .run(main);

    const result = deleteSession('root-1', {
      db,
      profileRoots: [join(config, 'projects')],
      copiesDir: copies,
      remove: (target) => rmSync(target, { recursive: true, force: true }),
    });

    expect(result).toEqual({ sessions: 2 });
    for (const gone of [main, sub, join(project, 'root-1'), history, env, copy]) expect(existsSync(gone)).toBe(false);
    expect(existsSync(other)).toBe(true);
    expect(db.prepare('SELECT id FROM sessions').all()).toEqual([{ id: 'other-1' }]);
  });

  it('deletes nothing when no served profile holds the session', () => {
    const file = put(join(dir, 'elsewhere', 'root-1.jsonl'));
    getDatabase().prepare("INSERT INTO sessions (id, source, project, status, file_path) VALUES ('root-1', 'claude-code', 'p', 'idle', ?)").run(file);
    const result = deleteSession('root-1', { db: getDatabase(), profileRoots: [join(dir, 'cfg', 'projects')], copiesDir: dir, remove: () => { throw new Error('no remove'); } });
    expect(result).toEqual({ error: 'No served profile holds this session' });
    expect(existsSync(file)).toBe(true);
  });
});
