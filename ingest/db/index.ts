/**
 * Ingest Service Database Layer
 *
 * Manages SQLite database connection, schema initialization, and lifecycle.
 * Uses better-sqlite3 for synchronous database operations.
 */

import Database from 'better-sqlite3';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { logger } from '../logger';

// ============================================================================
// Types
// ============================================================================

export interface DatabaseConfig {
  path: string;
}

// ============================================================================
// Module State
// ============================================================================

export let db: Database.Database | null = null;

// ============================================================================
// Database Operations
// ============================================================================

/**
 * Open database connection and enable WAL mode
 */
export function openDatabase(config: DatabaseConfig): Database.Database {
  if (db) {
    throw new Error('Database already open');
  }

  // Resolve path to handle relative paths
  const dbPath = path.resolve(config.path);

  // Create directory if it doesn't exist
  const dbDir = path.dirname(dbPath);
  fs.mkdir(dbDir, { recursive: true }).catch((err) => {
    logger.error(`Failed to create database directory: ${dbDir}`, err);
    throw new Error(`Failed to create database directory: ${err.message}`);
  });

  // Open database
  try {
    db = new Database(dbPath);
    logger.info(`Database opened: ${dbPath}`);
  } catch (err) {
    logger.error('Failed to open database', err);
    throw new Error(`Failed to open database: ${(err as Error).message}`);
  }

  // Enable WAL mode for better concurrency
  try {
    db.pragma('journal_mode = WAL');
    logger.debug('WAL mode enabled');
  } catch (err) {
    logger.error('Failed to enable WAL mode', err);
    throw new Error(`Failed to enable WAL mode: ${(err as Error).message}`);
  }

  return db;
}

/**
 * Version of schema.sql. Raise it with every change to schema.sql.
 *
 * WHY a rebuild, not migration steps: the DB is an index of the session
 * files, so ingest can make it again. Only session_notes holds data that the
 * files do not have, and a rebuild keeps it.
 */
export const SCHEMA_VERSION = 2;

/** Tables that schema.sql makes; initSchema checks that they exist. */
const SCHEMA_TABLES = [
  'sessions',
  'messages',
  'tool_calls',
  'tool_result_events',
  'subagent_links',
  'session_token_daily',
  'ingest_file_cursors',
  'session_notes',
];

/**
 * Make the schema of the open database current.
 *
 * WHAT: a new DB gets schema.sql. A DB made by another schema version is
 * rebuilt: all tables are dropped, schema.sql runs, and the session notes come
 * back; sync then indexes the session files again. A current DB only runs
 * schema.sql, which changes nothing (every statement is IF NOT EXISTS).
 */
export function initSchema(): void {
  if (!db) {
    throw new Error('Database not open. Call openDatabase() first.');
  }

  const version = db.pragma('user_version', { simple: true }) as number;
  const notes = version !== 0 && version !== SCHEMA_VERSION ? dropIndex(db, version) : [];

  try {
    db.exec(readSchemaSql());
  } catch (err) {
    logger.error('Failed to initialize schema', err);
    throw new Error(`Failed to initialize schema: ${(err as Error).message}`);
  }

  const restore = db.prepare('INSERT INTO session_notes (session_id, body, updated_at) VALUES (?, ?, ?)');
  for (const note of notes) restore.run(note.session_id, note.body, note.updated_at);
  db.pragma(`user_version = ${SCHEMA_VERSION}`);

  const tables = new Set(
    (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name),
  );
  const missing = SCHEMA_TABLES.filter((name) => !tables.has(name));
  if (missing.length > 0) {
    throw new Error(`Missing tables after schema initialization: ${missing.join(', ')}`);
  }
}

/** The text of schema.sql, next to this module (also in the built ingest/dist). */
function readSchemaSql(): string {
  const schemaPath = path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql');
  try {
    return readFileSync(schemaPath, 'utf-8');
  } catch (err) {
    logger.error(`Failed to read schema file: ${schemaPath}`, err);
    throw new Error(`Failed to read schema file: ${(err as Error).message}`);
  }
}

/** One row of session_notes. */
interface NoteRow {
  session_id: string;
  body: string;
  updated_at: string;
}

/**
 * Drop every table of a DB that another schema version made.
 *
 * WHY keep the notes: they are the user's own text, the only data that sync
 * cannot make again from the session files.
 *
 * @param database - The open DB
 * @param version  - Its schema version, for the log
 * @returns The session notes it had, to insert again
 */
function dropIndex(database: Database.Database, version: number): NoteRow[] {
  logger.info(`Schema version ${version} is not ${SCHEMA_VERSION}: rebuilding the index from the session files`);
  const hasNotes = database
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'session_notes'")
    .get() !== undefined;
  const notes = hasNotes
    ? (database.prepare('SELECT session_id, body, updated_at FROM session_notes').all() as NoteRow[])
    : [];
  const tables = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[];
  // WHY foreign keys off: a table can refer to one that is already dropped.
  database.pragma('foreign_keys = OFF');
  try {
    database.transaction(() => {
      for (const { name } of tables) database.exec(`DROP TABLE IF EXISTS "${name.replace(/"/g, '""')}"`);
    })();
  } finally {
    database.pragma('foreign_keys = ON');
  }
  return notes;
}

/**
 * Hash of a tool result's content, for the tool_result_events unique index.
 *
 * WHY: a unique index on the full content text would be as large as the text
 * itself. A hash keeps the same uniqueness.
 */
export function toolResultContentHash(content: string): string {
  return createHash('sha1').update(content).digest('hex');
}

/**
 * Close database connection
 */
export function closeDatabase(): void {
  if (!db) {
    logger.debug('Database not open, nothing to close');
    return;
  }

  try {
    db.close();
    db = null;
    logger.info('Database closed');
  } catch (err) {
    logger.error('Failed to close database', err);
    throw new Error(`Failed to close database: ${(err as Error).message}`);
  }
}

/**
 * Get active database connection
 * @throws Error if database not open
 */
export function getDatabase(): Database.Database {
  if (!db) {
    throw new Error('Database not open. Call openDatabase() first.');
  }
  return db;
}
