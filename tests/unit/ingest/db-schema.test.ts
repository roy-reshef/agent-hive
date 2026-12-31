/**
 * Schema tests: a new DB gets schema.sql and SCHEMA_VERSION; a second start
 * changes nothing; a DB of another schema version is rebuilt and keeps the
 * session notes; the unique indexes stop duplicate rows.
 */

import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import { rmSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { closeDatabase, getDatabase, initSchema, openDatabase, SCHEMA_VERSION, toolResultContentHash } from '@/ingest/db';

/** Names of the tables of a DB, sorted. */
function tableNames(database: Database.Database): string[] {
  return (database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as Array<{ name: string }>)
    .map((row) => row.name);
}

/** Insert one session row. */
function insertSession(database: Database.Database, id: string): void {
  database.prepare(`
    INSERT INTO sessions (id, source, project, started_at, status, file_path)
    VALUES (?, 'claude-code', 'demo', '2026-11-01T00:00:00.000Z', 'idle', ?)
  `).run(id, `/tmp/${id}.jsonl`);
}

describe('ingest database schema', () => {
  let dbPath: string | undefined;

  /** Open a new DB file for one test. */
  function openTestDatabase(name: string): void {
    dbPath = join(tmpdir(), `ingest-${name}-${randomUUID()}.db`);
    openDatabase({ path: dbPath });
  }

  /** Close the DB and open it again, as a restart of ingest does. */
  function reopen(): void {
    closeDatabase();
    openDatabase({ path: dbPath! });
  }

  afterEach(() => {
    closeDatabase();
    if (dbPath) {
      for (const suffix of ['', '-shm', '-wal']) rmSync(`${dbPath}${suffix}`, { force: true });
      dbPath = undefined;
    }
  });

  it('makes every table of schema.sql on a new DB and sets the schema version', () => {
    openTestDatabase('new');
    initSchema();

    const db = getDatabase();
    expect(tableNames(db)).toEqual([
      'agent_phases',
      'automation_settings',
      'factory_item_checks',
      'factory_item_loops',
      'factory_item_repos',
      'factory_items',
      'factory_rules',
      'ingest_file_cursors',
      'messages',
      'mission_pins',
      'reminders',
      'session_notes',
      'session_seen',
      'session_token_daily',
      'sessions',
      'subagent_links',
      'tool_calls',
      'tool_result_events',
    ]);
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION);
  });

  it('keeps the data on a second start', () => {
    openTestDatabase('restart');
    initSchema();
    insertSession(getDatabase(), 'kept');

    reopen();
    initSchema();

    expect(getDatabase().prepare('SELECT id FROM sessions').all()).toEqual([{ id: 'kept' }]);
  });

  // WHY: the DB is an index of the session files, so a DB of another schema
  // version is made again from the files. Only the notes are the user's own.
  it('rebuilds a DB of another schema version and keeps its session notes', () => {
    openTestDatabase('rebuild');
    const db = getDatabase();
    db.exec(`
      CREATE TABLE sessions (id TEXT PRIMARY KEY, old_column TEXT);
      CREATE TABLE old_table (id INTEGER);
      CREATE TABLE session_notes (session_id TEXT PRIMARY KEY, body TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO sessions (id, old_column) VALUES ('stale', 'x');
      INSERT INTO session_notes VALUES ('s-1', 'remember this', '2026-11-01T00:00:00.000Z');
    `);
    db.pragma(`user_version = ${SCHEMA_VERSION + 7}`);

    initSchema();

    const columns = (db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>).map((c) => c.name);
    expect(tableNames(db)).not.toContain('old_table');
    expect(columns).not.toContain('old_column');
    expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT session_id, body FROM session_notes').all()).toEqual([
      { session_id: 's-1', body: 'remember this' },
    ]);
    expect(db.pragma('user_version', { simple: true })).toBe(SCHEMA_VERSION);
  });

  it('rebuilds a DB of another schema version and keeps its mission pins', () => {
    openTestDatabase('rebuild-pins');
    const db = getDatabase();
    db.exec(`
      CREATE TABLE sessions (id TEXT PRIMARY KEY);
      CREATE TABLE mission_pins (pin_key TEXT PRIMARY KEY, profile TEXT NOT NULL, name TEXT NOT NULL,
        session_id TEXT NOT NULL, file_path TEXT NOT NULL, pinned_at TEXT NOT NULL);
      INSERT INTO mission_pins VALUES ('personal' || char(10) || 'app', 'personal', 'app', 's-1', '/x/s-1.jsonl', '2026-11-01T00:00:00.000Z');
    `);
    db.pragma(`user_version = ${SCHEMA_VERSION + 3}`);

    initSchema();

    expect(db.prepare('SELECT name, session_id, file_path FROM mission_pins').all()).toEqual([
      { name: 'app', session_id: 's-1', file_path: '/x/s-1.jsonl' },
    ]);
  });

  it('rebuilds a DB of another schema version and leaves its metrics log in place', () => {
    openTestDatabase('rebuild-metrics');
    initSchema();
    const db = getDatabase();
    db.exec(`
      INSERT INTO agent_phases (session_id, phase, at, since) VALUES ('s-1', 'turn_done', '2026-11-29T10:00:00.000Z', '2026-11-29T10:00:00.000Z');
      INSERT INTO session_seen (session_id, at) VALUES ('s-1', '2026-11-29T10:05:00.000Z');
    `);
    db.pragma(`user_version = ${SCHEMA_VERSION + 2}`);

    initSchema();

    expect(db.prepare('SELECT session_id, phase FROM agent_phases').all()).toEqual([{ session_id: 's-1', phase: 'turn_done' }]);
    expect(db.prepare('SELECT session_id, at FROM session_seen').all()).toEqual([{ session_id: 's-1', at: '2026-11-29T10:05:00.000Z' }]);
  });

  it('rebuilds a DB of another schema version and leaves its reminders in place', () => {
    openTestDatabase('rebuild-reminders');
    initSchema();
    const db = getDatabase();
    db.exec(`INSERT INTO reminders (title, details, due_at) VALUES ('Check PR', 'and CI', '2026-12-04T14:00:00.000Z')`);
    db.pragma(`user_version = ${SCHEMA_VERSION + 4}`);

    initSchema();

    expect(db.prepare('SELECT title, details, due_at FROM reminders').all()).toEqual([
      { title: 'Check PR', details: 'and CI', due_at: '2026-12-04T14:00:00.000Z' },
    ]);
  });

  it('rebuilds a DB of another schema version that has no notes table', () => {
    openTestDatabase('rebuild-no-notes');
    const db = getDatabase();
    db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY)');
    db.pragma(`user_version = ${SCHEMA_VERSION + 1}`);

    expect(() => initSchema()).not.toThrow();
    expect(db.prepare('SELECT COUNT(*) AS n FROM session_notes').get()).toEqual({ n: 0 });
  });

  // WHY: sync writes a session again after each change of its file, so the
  // unique indexes must stop a tool call, a result or a link from being stored twice.
  it('stops duplicate tool calls, tool results and subagent links', () => {
    openTestDatabase('unique');
    initSchema();
    const db = getDatabase();
    insertSession(db, 'session-constraints');

    const insertCall = db.prepare(`
      INSERT INTO tool_calls (session_id, message_ordinal, tool_id, name, category, input_json, status)
      VALUES ('session-constraints', 1, 'call-1', 'Bash', 'Bash', '{}', 'pending')
    `);
    insertCall.run();
    expect(() => insertCall.run()).toThrow();

    const toolCallId = (db.prepare("SELECT id FROM tool_calls WHERE tool_id = 'call-1'").get() as { id: number }).id;
    const insertResult = db.prepare(`
      INSERT INTO tool_result_events (tool_call_id, timestamp, content, is_partial, content_hash)
      VALUES (?, NULL, 'same output', 0, ?)
    `);
    insertResult.run(toolCallId, toolResultContentHash('same output'));
    expect(() => insertResult.run(toolCallId, toolResultContentHash('same output'))).toThrow();

    const insertLink = db.prepare(`
      INSERT INTO subagent_links (session_id, subagent_session_id, subagent_source, relationship, message_ordinal)
      VALUES ('session-constraints', 'child-1', 'claude-code', 'spawned', NULL)
    `);
    insertLink.run();
    expect(() => insertLink.run()).toThrow();
  });
});
