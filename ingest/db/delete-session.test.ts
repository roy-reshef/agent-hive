/**
 * Delete session tests (DB part)
 *
 * WHY: the Delete button removes a session for good. It must remove the
 * session with its subagents and every row about them, including the pin
 * (else its copy puts the transcript back) and the metrics log, and leave
 * every other session as it was.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmSync } from 'fs';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { closeDatabase, getDatabase, initSchema, openDatabase } from './index.js';
import { deleteSessionGroup, sessionGroupFiles } from './delete-session.js';

describe('deleteSessionGroup', () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = join(tmpdir(), `delete-session-${randomUUID()}.db`);
    openDatabase({ path: dbPath });
    initSchema();
  });

  afterEach(() => {
    closeDatabase();
    for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
  });

  /** A session with a message, a note, a pin, a phase and a seen mark. */
  function seed(id: string, rootId: string | null = null): void {
    const db = getDatabase();
    db.prepare(`INSERT INTO sessions (id, source, project, status, file_path, root_session_id, relationship_type)
      VALUES (?, 'claude-code', 'p', 'idle', ?, ?, ?)`).run(id, `/c/projects/p/${id}.jsonl`, rootId, rootId ? 'subagent' : 'root');
    db.prepare("INSERT INTO messages (id, session_id, ordinal, role, content) VALUES (?, ?, 0, 'user', 'hi')").run(`${id}-0`, id);
    db.prepare("INSERT INTO session_notes (session_id, body, updated_at) VALUES (?, 'memo', '2026-12-01')").run(id);
    db.prepare("INSERT INTO mission_pins (pin_key, profile, name, session_id, file_path, pinned_at) VALUES (?, 'personal', 'n', ?, ?, '2026-12-01')")
      .run(`pin-${id}`, id, `/c/projects/p/${id}.jsonl`);
    db.prepare("INSERT INTO agent_phases (session_id, phase, at) VALUES (?, 'working', '2026-12-01')").run(id);
    db.prepare("INSERT INTO session_seen (session_id, at) VALUES (?, '2026-12-01')").run(id);
  }

  function count(table: string, column: string, id: string): number {
    return (getDatabase().prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).get(id) as { n: number }).n;
  }

  it('gives the files of a session and of its subagents', () => {
    seed('root-1');
    seed('sub-1', 'root-1');
    seed('other-1');
    expect(sessionGroupFiles(getDatabase(), 'root-1').map((row) => row.id).sort()).toEqual(['root-1', 'sub-1']);
  });

  it('deletes the session, its subagents and every row about them, and nothing else', () => {
    seed('root-1');
    seed('sub-1', 'root-1');
    seed('other-1');
    const result = deleteSessionGroup(getDatabase(), 'root-1');
    expect(result.sessions).toBe(2);
    expect(result.pinnedIds.sort()).toEqual(['root-1', 'sub-1']);
    for (const id of ['root-1', 'sub-1']) {
      expect(count('sessions', 'id', id)).toBe(0);
      for (const table of ['messages', 'session_notes', 'mission_pins', 'agent_phases', 'session_seen']) {
        expect(count(table, 'session_id', id)).toBe(0);
      }
    }
    expect(count('sessions', 'id', 'other-1')).toBe(1);
    for (const table of ['messages', 'session_notes', 'mission_pins', 'agent_phases', 'session_seen']) {
      expect(count(table, 'session_id', 'other-1')).toBe(1);
    }
  });

  it('deletes nothing for an unknown session', () => {
    seed('other-1');
    expect(deleteSessionGroup(getDatabase(), 'nope')).toEqual({ sessions: 0, pinnedIds: [] });
    expect(count('sessions', 'id', 'other-1')).toBe(1);
  });
});
