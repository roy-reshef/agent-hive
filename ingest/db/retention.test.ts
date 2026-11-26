/**
 * Retention tests
 *
 * WHY: retention deletes data for good. It must delete whole session groups
 * (root plus subagents) only when the whole group is idle, remove every
 * derived row (or the dashboard shows orphans), and VACUUM only when enough
 * of the file is free.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { rmSync } from 'fs';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';
import { join } from 'path';
import { closeDatabase, getDatabase, initSchema, openDatabase } from './index.js';
import { deleteSessionsOutsideRetention, reclaimFreeSpace, retentionCutoffIso } from './retention.js';

const CUTOFF = '2026-10-12T00:00:00.000Z';
const OLD = '2026-10-01T00:00:00.000Z';
const RECENT = '2026-11-10T00:00:00.000Z';

describe('retention', () => {
  // A file in the temp dir: openDatabase creates its directory without waiting.
  let dbPath: string;

  beforeEach(() => {
    dbPath = join(tmpdir(), `retention-${randomUUID()}.db`);
    openDatabase({ path: dbPath });
    initSchema();
  });

  afterEach(() => {
    closeDatabase();
    for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
  });

  /** A session with one message, tool call, result, link, daily row, turn, cursor and note. */
  function seedSession(id: string, lastActivity: string, rootId: string | null = null): void {
    const db = getDatabase();
    db.prepare(`INSERT INTO sessions (id, source, project, status, file_path, file_mtime, root_session_id, relationship_type)
      VALUES (?, 'claude-code', 'p', 'idle', ?, ?, ?, ?)`)
      .run(id, `/x/${id}.jsonl`, lastActivity, rootId, rootId ? 'subagent' : 'root');
    db.prepare(`INSERT INTO messages (id, session_id, ordinal, role, content) VALUES (?, ?, 0, 'user', 'hello ${id}')`)
      .run(`${id}-0`, id);
    const call = db.prepare(`INSERT INTO tool_calls (session_id, message_ordinal, tool_id, name, input_json, status)
      VALUES (?, 0, ?, 'Bash', '{}', 'success')`).run(id, `t-${id}`);
    db.prepare('INSERT INTO tool_result_events (tool_call_id, content, is_partial) VALUES (?, ?, 0)')
      .run(call.lastInsertRowid, 'out');
    db.prepare(`INSERT INTO subagent_links (session_id, subagent_session_id, subagent_source, relationship)
      VALUES (?, ?, 'claude-code', 'spawned')`).run(id, `child-of-${id}`);
    db.prepare(`INSERT INTO session_token_daily (session_id, source, project, usage_date, attribution, total_tokens)
      VALUES (?, 'claude-code', 'p', '2026-10-01', 'message', 5)`).run(id);
    db.prepare(`INSERT INTO ingest_file_cursors (source_type, file_path, session_id, file_size, parser_version)
      VALUES ('claude-code', ?, ?, 1, 'v')`).run(`/x/${id}.jsonl`, id);
    db.prepare("INSERT INTO session_notes (session_id, body, updated_at) VALUES (?, 'memo', ?)").run(id, lastActivity);
  }

  function count(table: string, where = '1 = 1'): number {
    return (getDatabase().prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get() as { n: number }).n;
  }

  it('deletes an idle group with every derived row, and keeps active groups', () => {
    seedSession('old-root', OLD);
    seedSession('old-child', OLD, 'old-root');
    seedSession('new-root', RECENT);

    const deleted = deleteSessionsOutsideRetention(getDatabase(), CUTOFF);

    expect(deleted).toBe(2);
    expect(getDatabase().prepare('SELECT id FROM sessions').all()).toEqual([{ id: 'new-root' }]);
    for (const table of ['messages', 'tool_calls', 'subagent_links', 'session_token_daily', 'ingest_file_cursors', 'session_notes']) {
      expect(count(table, "session_id LIKE 'old-%'")).toBe(0);
    }
    expect(count('tool_result_events')).toBe(1);
    expect(count('session_notes')).toBe(1);
  });

  it('keeps a group while any member is active', () => {
    seedSession('root-a', OLD);
    seedSession('child-a', RECENT, 'root-a');
    seedSession('root-b', RECENT);
    seedSession('child-b', OLD, 'root-b');

    expect(deleteSessionsOutsideRetention(getDatabase(), CUTOFF)).toBe(0);
    expect(count('sessions')).toBe(4);
  });

  it('keeps an idle group that holds a kept (pinned) session, with its subagents', () => {
    seedSession('pinned-root', OLD);
    seedSession('pinned-child', OLD, 'pinned-root');
    seedSession('other', OLD);

    expect(deleteSessionsOutsideRetention(getDatabase(), CUTOFF, new Set(['pinned-root']))).toBe(1);
    expect(getDatabase().prepare('SELECT id FROM sessions ORDER BY id').all()).toEqual([{ id: 'pinned-child' }, { id: 'pinned-root' }]);
    // The next run without the pin deletes the group.
    expect(deleteSessionsOutsideRetention(getDatabase(), CUTOFF)).toBe(2);
  });

  it('uses ended_at when file_mtime is missing, and runs again without errors', () => {
    seedSession('s-1', OLD);
    getDatabase().prepare("UPDATE sessions SET file_mtime = NULL, ended_at = ? WHERE id = 's-1'").run(RECENT);

    expect(deleteSessionsOutsideRetention(getDatabase(), CUTOFF)).toBe(0);
    expect(deleteSessionsOutsideRetention(getDatabase(), '2026-12-01T00:00:00.000Z')).toBe(1);
    expect(deleteSessionsOutsideRetention(getDatabase(), '2026-12-01T00:00:00.000Z')).toBe(0);
  });

  it('VACUUMs only when enough of the file is free', () => {
    const db = getDatabase();
    seedSession('big', OLD);
    const insert = db.prepare("INSERT INTO messages (id, session_id, ordinal, role, content) VALUES (?, 'big', ?, 'assistant', ?)");
    db.transaction(() => {
      for (let i = 1; i <= 400; i++) insert.run(`big-${i}`, i, 'x'.repeat(20_000));
    })();

    const busy = reclaimFreeSpace(db, { minFreeRatio: 0.1, minFreeBytes: 1024 });
    expect(busy.vacuumed).toBe(false);

    deleteSessionsOutsideRetention(db, CUTOFF);
    const reclaimed = reclaimFreeSpace(db, { minFreeRatio: 0.1, minFreeBytes: 1024 });
    expect(reclaimed.vacuumed).toBe(true);
    expect(reclaimed.bytesAfter).toBeLessThan(reclaimed.bytesBefore / 2);
    expect(reclaimFreeSpace(db, { minFreeRatio: 0.1, minFreeBytes: 1024 }).vacuumed).toBe(false);
  });
});

describe('retentionCutoffIso', () => {
  it('is the given number of days before now', () => {
    expect(retentionCutoffIso(30, new Date('2026-11-11T10:00:00.000Z'))).toBe('2026-10-12T10:00:00.000Z');
  });
});
