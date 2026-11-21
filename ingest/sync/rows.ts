/**
 * Derived Row Writers
 *
 * WHAT: the column lists, SQL and parameter mappers for the rows a session
 * write derives (messages, tool_calls, tool_result_events, subagent_links),
 * and a per-connection cache of prepared statements.
 *
 * WHY one module: the full write and the append write must store the same
 * columns from the same fields, or a live session shows other rows than
 * after a reindex. The two keep their own conflict rule: the full write
 * deletes the old rows and inserts strictly; the append write is idempotent
 * (OR IGNORE, upsert).
 *
 * @module ingest/sync/rows
 */

import type Database from 'better-sqlite3';
import type { TraceMessage, TraceSubagentLink, TraceToolCall, TraceToolResultEvent } from '@/types/trace';
import { toolResultContentHash } from '../db';

const statements = new WeakMap<Database.Database, Map<string, Database.Statement>>();

/**
 * A prepared statement for this connection, prepared once.
 *
 * WHY: a sync writes thousands of files; preparing the same SQL for each
 * one costs time for nothing. WHY a WeakMap: a closed connection (tests open
 * many) frees its statements.
 *
 * @param db  - The connection
 * @param sql - The SQL text
 */
export function cachedStatement(db: Database.Database, sql: string): Database.Statement {
  let byDb = statements.get(db);
  if (!byDb) {
    byDb = new Map();
    statements.set(db, byDb);
  }
  let statement = byDb.get(sql);
  if (!statement) {
    statement = db.prepare(sql);
    byDb.set(sql, statement);
  }
  return statement;
}

/**
 * Text for a TEXT column: strings as they are, buffers as UTF-8, other
 * values as JSON, null and undefined as ''.
 *
 * @param value - Any parser value
 */
export function coerceSqlText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  if (Buffer.isBuffer(value)) return value.toString('utf8');

  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

const MESSAGE_COLUMNS = `
          id, session_id, ordinal, role, content, timestamp, model,
          has_tool_use, turn_id, turn_index, is_real_user_input,
          token_usage_json, source_file, source_line
        `;
const MESSAGE_VALUES = 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)';
/** Insert a message; fails on a duplicate id (full write, after the delete). */
export const INSERT_MESSAGE_SQL = `INSERT INTO messages (${MESSAGE_COLUMNS}) ${MESSAGE_VALUES}`;
/** Insert a message unless its id is stored (append write). */
export const INSERT_MESSAGE_IF_NEW_SQL = `INSERT OR IGNORE INTO messages (${MESSAGE_COLUMNS}) ${MESSAGE_VALUES}`;

const TOOL_CALL_INSERT = `INSERT INTO tool_calls (
          session_id, message_ordinal, tool_id, name, category,
          input_json, status, error, duration_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;
/** Insert a tool call (full write). */
export const INSERT_TOOL_CALL_SQL = TOOL_CALL_INSERT;
/** Insert a tool call, or update the stored one with the same tool id (append write). */
export const UPSERT_TOOL_CALL_SQL = `${TOOL_CALL_INSERT}
        ON CONFLICT(session_id, tool_id) DO UPDATE SET
          message_ordinal = excluded.message_ordinal,
          name = excluded.name,
          category = excluded.category,
          input_json = excluded.input_json,
          status = excluded.status,
          error = excluded.error,
          duration_ms = excluded.duration_ms`;

const RESULT_EVENT_COLUMNS = 'tool_result_events (tool_call_id, timestamp, content, is_partial, content_hash) VALUES (?, ?, ?, ?, ?)';
/** Insert a tool result event (full write). */
export const INSERT_RESULT_EVENT_SQL = `INSERT INTO ${RESULT_EVENT_COLUMNS}`;
/** Insert a tool result event unless it is stored (append write). */
export const INSERT_RESULT_EVENT_IF_NEW_SQL = `INSERT OR IGNORE INTO ${RESULT_EVENT_COLUMNS}`;

const SUBAGENT_LINK_COLUMNS = `subagent_links (
          session_id, subagent_session_id, subagent_source, relationship, message_ordinal
        ) VALUES (?, ?, ?, ?, ?)`;
/** Insert a subagent link (full write). */
export const INSERT_SUBAGENT_LINK_SQL = `INSERT INTO ${SUBAGENT_LINK_COLUMNS}`;
/** Insert a subagent link unless it is stored (append write). */
export const INSERT_SUBAGENT_LINK_IF_NEW_SQL = `INSERT OR IGNORE INTO ${SUBAGENT_LINK_COLUMNS}`;

/**
 * The message ordinals that have a tool call: their rows get has_tool_use = 1.
 *
 * @param toolCalls - The tool calls of the write
 */
export function toolCallOrdinals(toolCalls: Iterable<Pick<TraceToolCall, 'messageOrdinal'>>): Set<number> {
  const ordinals = new Set<number>();
  for (const toolCall of toolCalls) {
    if (typeof toolCall.messageOrdinal === 'number') ordinals.add(toolCall.messageOrdinal);
  }
  return ordinals;
}

/**
 * Parameters of a messages row, in MESSAGE_COLUMNS order.
 *
 * WHY the id fallback: a parser without message ids still gets a stable id,
 * `<session id>:<ordinal>`, so a reindex replaces the same rows.
 *
 * @param sessionId  - The session
 * @param message    - The parsed message
 * @param hasToolUse - True when a tool call belongs to the message
 */
export function messageParams(sessionId: string, message: TraceMessage, hasToolUse: boolean): unknown[] {
  const messageId = (message.id && message.id.trim()) ? message.id : `${sessionId}:${message.ordinal}`;
  return [
    messageId,
    sessionId,
    message.ordinal,
    message.role,
    message.content,
    message.timestamp || null,
    message.model || '',
    hasToolUse ? 1 : 0,
    message.turnId || null,
    typeof message.turnIndex === 'number' ? message.turnIndex : null,
    message.isRealUserInput ? 1 : 0,
    message.tokenUsage ? JSON.stringify(message.tokenUsage) : '',
    message.sourceMetadata.sourceFile,
    message.sourceMetadata.sourceLine || null,
  ];
}

/**
 * Parameters of a tool_calls row, in TOOL_CALL_INSERT order.
 *
 * @param sessionId - The session
 * @param toolCall  - The parsed tool call
 */
export function toolCallParams(sessionId: string, toolCall: TraceToolCall): unknown[] {
  return [
    sessionId,
    toolCall.messageOrdinal ?? 0,
    toolCall.id,
    toolCall.name,
    toolCall.category || 'Other',
    coerceSqlText(toolCall.inputJson),
    toolCall.status,
    toolCall.error || null,
    toolCall.durationMs || null,
  ];
}

/**
 * Parameters of a tool_result_events row.
 *
 * @param toolCallRowId - tool_calls.id of the call the result belongs to
 * @param event         - The parsed result event
 */
export function resultEventParams(toolCallRowId: number | bigint, event: TraceToolResultEvent): unknown[] {
  const content = coerceSqlText(event.content);
  return [toolCallRowId, event.timestamp || null, content, event.isPartial ? 1 : 0, toolResultContentHash(content)];
}

/**
 * Parameters of a subagent_links row.
 *
 * @param sessionId - The parent session
 * @param link      - The parsed link
 */
export function subagentLinkParams(sessionId: string, link: TraceSubagentLink): unknown[] {
  return [
    sessionId,
    link.subagentSessionId,
    link.subagentSource,
    link.relationship,
    typeof link.messageOrdinal === 'number' ? link.messageOrdinal : null,
  ];
}
