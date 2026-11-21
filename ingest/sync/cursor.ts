/**
 * File Cursors
 *
 * WHAT: reads and writes ingest_file_cursors, and decides per file whether
 * sync skips it, appends to it, or parses it fully.
 *
 * WHY: the decision is file-level only (identity, size, mtime, parser
 * version, stored rows). Where an append resumes inside the file is the
 * provider's own state, which this module stores but never reads.
 *
 * @module ingest/sync/cursor
 */

import Database from 'better-sqlite3';
import * as fs from 'fs';
import { getDatabase } from '../db';
import { PROVIDERS } from '../providers';
import type { ParseResult, ProviderCursorState } from '../parser/types';
import { cachedStatement } from './rows';
import type {
  CursorDecision,
  CursorFallbackReason,
  FileSnapshot,
  FileSnapshotWithIdentity,
  IngestFileCursor,
  SyncSourceOptions,
  SyncSourceType,
  UpsertCursorInput,
} from './types';

export function tryGetFileSnapshot(filePath: string): FileSnapshot | undefined {
  try {
    const stats = fs.statSync(filePath);
    return {
      size: stats.size,
      mtimeIso: new Date(stats.mtimeMs).toISOString(),
      inode: stats.ino,
      device: stats.dev,
    };
  } catch {
    return undefined;
  }
}

export function readFileSnapshotWithIdentity(filePath: string): FileSnapshotWithIdentity | undefined {
  return tryGetFileSnapshot(filePath);
}

function rowToCursor(row: Record<string, unknown>): IngestFileCursor {
  return {
    sourceType: row.source_type as SyncSourceType,
    filePath: row.file_path as string,
    sessionId: (row.session_id as string | null) ?? null,
    fileSize: Number(row.file_size ?? 0),
    fileMtime: (row.file_mtime as string | null) ?? null,
    fileInode: row.file_inode == null ? null : Number(row.file_inode),
    fileDevice: row.file_device == null ? null : Number(row.file_device),
    parserVersion: String(row.parser_version ?? ''),
    providerState: parseProviderState(row.provider_state),
    lastMessageOrdinal: Number(row.last_message_ordinal ?? -1),
    lastTurnIndex: Number(row.last_turn_index ?? -1),
    lastSuccessAt: (row.last_success_at as string | null) ?? null,
    lastFallbackReason: (row.last_fallback_reason as string | null) ?? null,
  };
}

/** Parse the stored provider state; null when it is missing or not a JSON object. */
function parseProviderState(value: unknown): ProviderCursorState | null {
  if (typeof value !== 'string' || !value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as ProviderCursorState : null;
  } catch {
    return null;
  }
}

export function getIngestFileCursor(
  sourceType: SyncSourceType,
  filePath: string,
  database: Database.Database = getDatabase()
): IngestFileCursor | undefined {
  const row = cachedStatement(database, `
    SELECT *
    FROM ingest_file_cursors
    WHERE source_type = ? AND file_path = ?
  `).get(sourceType, filePath) as Record<string, unknown> | undefined;

  return row ? rowToCursor(row) : undefined;
}

export function getSessionDerivedRowsReparseReason(
  database: Database.Database,
  sessionId: string | null
): CursorFallbackReason | null {
  if (!sessionId) return 'missing_cursor_session';

  try {
    const session = cachedStatement(database, `
      SELECT message_count
      FROM sessions
      WHERE id = ?
    `).get(sessionId) as {
      message_count: number | null;
    } | undefined;

    if (!session) return 'missing_cursor_session_row';

    const expectedMessages = Number(session.message_count ?? 0);
    if (expectedMessages > 0) {
      const actual = cachedStatement(database, `
        SELECT COUNT(*) AS count
        FROM messages
        WHERE session_id = ?
      `).get(sessionId) as { count: number };

      if (Number(actual.count ?? 0) < expectedMessages) {
        return 'derived_rows_missing';
      }
    }
  } catch {
    return null;
  }

  try {
    const session = cachedStatement(database, `
      SELECT
        source,
        total_input_tokens,
        total_output_tokens,
        total_cache_read_tokens,
        total_cache_write_tokens,
        total_reasoning_tokens,
        total_tokens
      FROM sessions
      WHERE id = ?
    `).get(sessionId) as {
      source: SyncSourceType;
      total_input_tokens: number | null;
      total_output_tokens: number | null;
      total_cache_read_tokens: number | null;
      total_cache_write_tokens: number | null;
      total_reasoning_tokens: number | null;
      total_tokens: number | null;
    } | undefined;

    if (!session) return null;

    const channelTotal =
      Number(session.total_input_tokens ?? 0)
      + Number(session.total_output_tokens ?? 0)
      + Number(session.total_cache_read_tokens ?? 0)
      + Number(session.total_cache_write_tokens ?? 0)
      + Number(session.total_reasoning_tokens ?? 0);
    const tokenTotal = Math.max(Number(session.total_tokens ?? 0), channelTotal);

    if (tokenTotal <= 0) return null;

    const daily = cachedStatement(database, `
      SELECT COUNT(*) AS count
      FROM session_token_daily
      WHERE session_id = ?
    `).get(sessionId) as { count: number };

    return Number(daily.count ?? 0) === 0
      ? 'derived_rows_missing'
      : null;
  } catch {
    return null;
  }
}

/**
 * Decide how to sync one file: skip it, append to it, or parse it fully.
 *
 * WHAT sync checks here is file-level only (identity, size, mtime, parser
 * version, stored rows). Where the new data starts inside the file is the
 * provider's business: it keeps that in its cursor state.
 */
export function decideCursorSync(
  sourceType: SyncSourceType,
  filePath: string,
  snapshot: FileSnapshotWithIdentity | undefined,
  opts: SyncSourceOptions,
  database?: Database.Database
): CursorDecision {
  if (!snapshot) {
    return { type: 'full_reparse', reason: 'snapshot_unavailable' };
  }

  if (opts.force) {
    return { type: 'full_reparse', reason: 'force', snapshot };
  }

  const cursor = getIngestFileCursor(sourceType, filePath, database ?? getDatabase());
  if (!cursor) {
    return { type: 'full_reparse', reason: 'no_cursor', snapshot };
  }

  const derivedRowsReason = getSessionDerivedRowsReparseReason(
    database ?? getDatabase(),
    cursor.sessionId
  );
  if (derivedRowsReason) {
    return { type: 'full_reparse', reason: derivedRowsReason, cursor, snapshot };
  }

  if (cursor.parserVersion !== PROVIDERS[sourceType].parserVersion) {
    return { type: 'full_reparse', reason: 'parser_version_changed', cursor, snapshot };
  }

  if (cursor.lastMessageOrdinal < -1 || cursor.lastTurnIndex < -1) {
    return { type: 'full_reparse', reason: 'invalid_cursor', cursor, snapshot };
  }

  if (snapshot.size < cursor.fileSize) {
    return { type: 'full_reparse', reason: 'truncated', cursor, snapshot };
  }

  if (cursor.fileInode == null || cursor.fileDevice == null) {
    return { type: 'full_reparse', reason: 'file_identity_changed', cursor, snapshot };
  }

  if (cursor.fileInode !== snapshot.inode || cursor.fileDevice !== snapshot.device) {
    return { type: 'full_reparse', reason: 'file_identity_changed', cursor, snapshot };
  }

  if (snapshot.size === cursor.fileSize && snapshot.mtimeIso === cursor.fileMtime) {
    return { type: 'skip_unchanged', cursor, snapshot };
  }

  if (!cursor.providerState) {
    return { type: 'full_reparse', reason: 'no_provider_state', cursor, snapshot };
  }

  return {
    type: 'incremental_append',
    cursor,
    snapshot,
    state: cursor.providerState,
    startOrdinal: cursor.lastMessageOrdinal + 1,
    startTurnIndex: cursor.lastTurnIndex,
  };
}

export function upsertIngestFileCursor(database: Database.Database, input: UpsertCursorInput): void {
  cachedStatement(database, `
    INSERT INTO ingest_file_cursors (
      source_type,
      file_path,
      session_id,
      file_size,
      file_mtime,
      file_inode,
      file_device,
      parser_version,
      provider_state,
      last_message_ordinal,
      last_turn_index,
      last_success_at,
      last_fallback_reason
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_type, file_path) DO UPDATE SET
      session_id = excluded.session_id,
      file_size = excluded.file_size,
      file_mtime = excluded.file_mtime,
      file_inode = excluded.file_inode,
      file_device = excluded.file_device,
      parser_version = excluded.parser_version,
      provider_state = excluded.provider_state,
      last_message_ordinal = excluded.last_message_ordinal,
      last_turn_index = excluded.last_turn_index,
      last_success_at = excluded.last_success_at,
      last_fallback_reason = excluded.last_fallback_reason
  `).run(
    input.sourceType,
    input.filePath,
    input.sessionId,
    input.snapshot.size,
    input.snapshot.mtimeIso,
    input.snapshot.inode,
    input.snapshot.device,
    PROVIDERS[input.sourceType].parserVersion,
    input.providerState ? JSON.stringify(input.providerState) : null,
    input.lastMessageOrdinal,
    input.lastTurnIndex,
    new Date().toISOString(),
    input.fallbackReason
  );
}

/**
 * The cursor to store after a full parse.
 *
 * WHY the snapshot from before the parse: when the file grows during the
 * parse, the next sync sees a larger size and appends from the provider's
 * state. A stat after the parse would mark those bytes as read.
 */
export function cursorAfterFullParse(
  sourceType: SyncSourceType,
  filePath: string,
  parseResult: ParseResult,
  snapshot: FileSnapshotWithIdentity,
  fallbackReason: string | null
): UpsertCursorInput {
  return {
    sourceType,
    filePath,
    sessionId: parseResult.session.id,
    snapshot,
    providerState: parseResult.cursorState ?? null,
    lastMessageOrdinal: parseResult.messages.reduce((max, message) => Math.max(max, message.ordinal), -1),
    lastTurnIndex: parseResult.messages.reduce(
      (max, message) => Math.max(max, typeof message.turnIndex === 'number' ? message.turnIndex : -1),
      -1
    ),
    fallbackReason,
  };
}
