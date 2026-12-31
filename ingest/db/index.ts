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
 * files, so ingest can make it again. Only session_notes, mission_pins, the
 * metrics log, the reminders, the automation settings and the factory items with their repositories, checks, loops and rules (KEPT_TABLES) hold data that the files do not
 * have, and a rebuild keeps them.
 */
export const SCHEMA_VERSION = 9;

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
  'mission_pins',
  'agent_phases',
  'session_seen',
  'reminders',
  'automation_settings',
  'factory_items',
  'factory_item_repos',
  'factory_item_checks',
  'factory_item_loops',
  'factory_rules',
];

/**
 * The tables a rebuild leaves in place: the metrics log (db/metrics-log.ts),
 * the reminders (db/reminders.ts), the automation settings
 * (db/automation-settings.ts) and the factory items with their repositories
 * (db/factory-items.ts).
 *
 * WHY in place, not read out and put back as the notes and the pins: the log
 * grows every day, and the rows of these tables do not refer to the index.
 */
const KEPT_TABLES: ReadonlySet<string> = new Set([
  'agent_phases', 'session_seen', 'reminders', 'automation_settings',
  'factory_items', 'factory_item_repos', 'factory_item_checks', 'factory_item_loops', 'factory_rules',
]);

/**
 * Make the schema of the open database current.
 *
 * WHAT: a new DB gets schema.sql. A DB made by another schema version is
 * rebuilt: all tables but KEPT_TABLES are dropped, schema.sql runs, and the
 * session notes and the mission pins come back; sync then indexes the session
 * files again. A current DB only runs
 * schema.sql, which changes nothing (every statement is IF NOT EXISTS).
 */
export function initSchema(): void {
  if (!db) {
    throw new Error('Database not open. Call openDatabase() first.');
  }

  const version = db.pragma('user_version', { simple: true }) as number;
  const kept = version !== 0 && version !== SCHEMA_VERSION ? dropIndex(db, version) : { notes: [], pins: [] };

  try {
    db.exec(readSchemaSql());
  } catch (err) {
    logger.error('Failed to initialize schema', err);
    throw new Error(`Failed to initialize schema: ${(err as Error).message}`);
  }

  const restoreNote = db.prepare('INSERT INTO session_notes (session_id, body, updated_at) VALUES (?, ?, ?)');
  for (const note of kept.notes) restoreNote.run(note.session_id, note.body, note.updated_at);
  const restorePin = db.prepare(
    'INSERT INTO mission_pins (pin_key, profile, name, session_id, file_path, pinned_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  for (const pin of kept.pins) restorePin.run(pin.pin_key, pin.profile, pin.name, pin.session_id, pin.file_path, pin.pinned_at);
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

/** One row of mission_pins. */
interface PinRow {
  pin_key: string;
  profile: string;
  name: string;
  session_id: string;
  file_path: string;
  pinned_at: string;
}

/**
 * The rows of a table that a DB of an older schema may not have.
 *
 * @param database - The open DB
 * @param table    - The table name
 * @param select   - The query that reads its rows
 * @returns Its rows; none when the table does not exist
 */
function rowsIfTable<T>(database: Database.Database, table: string, select: string): T[] {
  const exists = database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
  return exists ? (database.prepare(select).all() as T[]) : [];
}

/**
 * Drop every table of a DB that another schema version made, except the
 * metrics log, the reminders, the automation settings and the factory items (KEPT_TABLES).
 *
 * WHY keep the notes, the pins, the log, the reminders, the automation settings and the factory items: they are the user's own data, the
 * only data that sync cannot make again from the session files.
 *
 * @param database - The open DB
 * @param version  - Its schema version, for the log
 * @returns The session notes and the mission pins it had, to insert again
 */
function dropIndex(database: Database.Database, version: number): { notes: NoteRow[]; pins: PinRow[] } {
  logger.info(`Schema version ${version} is not ${SCHEMA_VERSION}: rebuilding the index from the session files`);
  const notes = rowsIfTable<NoteRow>(database, 'session_notes', 'SELECT session_id, body, updated_at FROM session_notes');
  const pins = rowsIfTable<PinRow>(
    database,
    'mission_pins',
    'SELECT pin_key, profile, name, session_id, file_path, pinned_at FROM mission_pins',
  );
  const tables = (database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[]).filter(({ name }) => !KEPT_TABLES.has(name));
  // WHY foreign keys off: a table can refer to one that is already dropped.
  database.pragma('foreign_keys = OFF');
  try {
    database.transaction(() => {
      for (const { name } of tables) database.exec(`DROP TABLE IF EXISTS "${name.replace(/"/g, '""')}"`);
    })();
  } finally {
    database.pragma('foreign_keys = ON');
  }
  return { notes, pins };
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
