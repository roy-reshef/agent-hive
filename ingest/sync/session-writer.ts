/**
 * Session Writer
 *
 * WHAT: writes a parsed session (full parse) or an append delta into SQLite,
 * with its derived rows and file cursor in one transaction, then emits the
 * SSE invalidation events.
 *
 * @module ingest/sync/session-writer
 */

import Database from 'better-sqlite3';
import * as crypto from 'crypto';
import * as fs from 'fs';
import { getDatabase } from '../db';
import type { IncrementalParseDelta, ParseResult } from '../parser/types';
import { sseManager } from '../src/sse';
import { PROVIDERS } from '../providers';
import { tokenUsageTotal } from '../tokens';
import type { TraceSource, TraceToolCall } from '@/types/trace';
import {
  getSessionDerivedRowsReparseReason,
  upsertIngestFileCursor,
} from './cursor';
import {
  addDailyTokenRollup,
  addDailyTokenRows,
  buildDailyTokenRowsForDelta,
  buildDailyTokenRowsForParseResult,
  getSessionTokenTotals,
  insertDailyTokenRows,
  normalizeTokenUsage,
  type DailyTokenRollupRow,
} from './token-rollups';
import {
  cachedStatement,
  INSERT_MESSAGE_IF_NEW_SQL,
  INSERT_MESSAGE_SQL,
  INSERT_RESULT_EVENT_IF_NEW_SQL,
  INSERT_RESULT_EVENT_SQL,
  INSERT_SUBAGENT_LINK_IF_NEW_SQL,
  INSERT_SUBAGENT_LINK_SQL,
  INSERT_TOOL_CALL_SQL,
  messageParams,
  resultEventParams,
  subagentLinkParams,
  toolCallOrdinals,
  toolCallParams,
  UPSERT_TOOL_CALL_SQL,
} from './rows';
import type { CursorDecision, SyncResult, WriteSessionOptions } from './types';

/**
 * Compute SHA-256 hash of a file for skip-cache deduplication.
 *
 * @param filePath - Path to the file on disk
 * @returns Hex-encoded SHA-256 digest
 */
export function computeFileHash(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buffer = Buffer.allocUnsafe(1024 * 1024);

  try {
    let bytesRead = 0;
    do {
      bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (bytesRead > 0) {
        hash.update(buffer.subarray(0, bytesRead));
      }
    } while (bytesRead > 0);
  } finally {
    fs.closeSync(fd);
  }

  return hash.digest('hex');
}

function buildParserCacheHash(source: TraceSource, fileHash: string): string {
  return `${PROVIDERS[source].parserVersion}:${source}:${fileHash}`;
}


/**
 * Write a parsed session to the database
 *
 * Handles session upsert (insert or update) and message insertion.
 * If session already exists, deletes derived rows in dependency order
 * (tool_result_events → tool_calls → turns → messages) and inserts replacements.
 *
 * All writes are wrapped in a single database.transaction() call so partial
 * failures roll back automatically (better-sqlite3 synchronous transactions).
 *
 * Supports skip cache: if sourceFile is provided and its hash matches the
 * stored file_hash, skips the entire parse-and-write operation unless force=true.
 *
 * @param parseResult - Parsed session data from any parser
 * @param db - Optional database connection (defaults to getDatabase())
 * @param sourceFile - Optional file path for hash-based skip cache and file_path column
 * @param options - Optional flags: force=true bypasses hash skip cache
 * @returns SyncResult with counts and errors
 */
export function writeSessionToDatabase(
  parseResult: ParseResult,
  db?: Database.Database,
  sourceFile?: string,
  options?: WriteSessionOptions
): SyncResult {
  const database = db || getDatabase();
  const errors: string[] = [];
  let sessionsInserted = 0;
  let sessionsUpdated = 0;
  let messagesInserted = 0;
  let toolCallsInserted = 0;
  let toolResultEventsInserted = 0;

  try {
    // Compute file hash for skip cache (if sourceFile provided)
    let fileHash: string | null = null;
    let fileSize: number | null = null;
    let fileMtime: string | null = null;
    const lastSyncAt = new Date().toISOString();
    if (sourceFile) {
      const statsPath = options?.sourceFileStatsPath ?? sourceFile;
      if (!options?.cacheFileHash) {
        fileHash = computeFileHash(sourceFile);
      }
      if (options?.fileSnapshot) {
        fileSize = options.fileSnapshot.size;
        fileMtime = options.fileSnapshot.mtimeIso;
      } else {
        const stats = fs.statSync(statsPath);
        fileSize = stats.size;
        fileMtime = new Date(stats.mtimeMs).toISOString();
      }
    }
    const cacheFileHash = options?.cacheFileHash ?? (fileHash
      ? buildParserCacheHash(parseResult.session.source, fileHash)
      : null);

    // Check if session already exists
    const existing = cachedStatement(database, 
      'SELECT id, file_hash, name, project FROM sessions WHERE id = ?'
    ).get(parseResult.session.id) as { id: string; file_hash: string | null; name: string | null; project: string | null } | undefined;
    const parsedProject =
      parseResult.session.project && parseResult.session.project !== 'default'
        ? parseResult.session.project
        : '';

    // Skip cache: if hash matches AND force is not set, skip derived-row writes
    // but still refresh metadata that can be repaired cheaply from the parser.
    const derivedRowsReason = existing
      ? getSessionDerivedRowsReparseReason(database, existing.id)
      : null;
    if (existing && cacheFileHash && existing.file_hash === cacheFileHash && !options?.force && !derivedRowsReason) {
      cachedStatement(database, `
        UPDATE sessions SET
          file_size = ?,
          file_mtime = ?,
          last_sync_at = ?,
          name = CASE WHEN (name IS NULL OR name = '') THEN ? ELSE name END,
          project = COALESCE(NULLIF(?, ''), project),
          cwd = COALESCE(NULLIF(?, ''), cwd),
          git_branch = COALESCE(NULLIF(?, ''), git_branch)
        WHERE id = ?
      `).run(
        fileSize,
        fileMtime,
        lastSyncAt,
        parseResult.session.name || '',
        parsedProject,
        parseResult.session.cwd || '',
        parseResult.session.gitBranch || '',
        parseResult.session.id
      );
      if (options?.cursor) upsertIngestFileCursor(database, options.cursor);

      return {
        sessionsInserted: 0,
        sessionsUpdated: 0,
        messagesInserted: 0,
        toolCallsInserted: 0,
        toolResultEventsInserted: 0,
        errors: [],
      };
    }

    // Message ordinals with a tool call: their rows get has_tool_use = 1.
    const toolOrdinals = toolCallOrdinals(
      parseResult.activities.filter((activity): activity is TraceToolCall => activity.type === 'tool_call')
    );

    const {
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      reasoningTokens,
      totalTokens,
    } = getSessionTokenTotals(parseResult);
    const dailyTokenRows = buildDailyTokenRowsForParseResult(parseResult, fileMtime, {
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      reasoningTokens,
      totalTokens,
    });

    // -------------------------------------------------------------------------
    // Transactional write: all inserts/deletes in a single SQLite transaction
    // -------------------------------------------------------------------------
    const writeTransaction = database.transaction(() => {
      if (existing) {
        // Delete derived rows in dependency order before re-inserting
        // tool_result_events reference tool_calls, so delete events first.
        cachedStatement(database, `
          DELETE FROM tool_result_events
          WHERE tool_call_id IN (
            SELECT id FROM tool_calls WHERE session_id = ?
          )
        `).run(parseResult.session.id);
        cachedStatement(database, 'DELETE FROM tool_calls WHERE session_id = ?').run(parseResult.session.id);
        cachedStatement(database, 'DELETE FROM subagent_links WHERE session_id = ?').run(parseResult.session.id);
        cachedStatement(database, 'DELETE FROM messages WHERE session_id = ?').run(parseResult.session.id);
        cachedStatement(database, 'DELETE FROM session_token_daily WHERE session_id = ?').run(parseResult.session.id);

        // Update session metadata
        cachedStatement(database, `
          UPDATE sessions SET
            started_at = ?,
            ended_at = ?,
            status = ?,
            message_count = ?,
            user_message_count = ?,
            total_output_tokens = ?,
            total_input_tokens = ?,
            total_cache_read_tokens = ?,
            total_cache_write_tokens = ?,
            total_reasoning_tokens = ?,
            total_tokens = ?,
            has_tool_calls = ?,
            parser_malformed_lines = ?,
            is_truncated = ?,
            termination_status = ?,
            name = ?,
            user_named = ?,
            recap = ?,
            recap_at = ?,
            project = ?,
            root_session_id = ?,
            parent_session_id = ?,
            relationship_type = ?,
            cwd = ?,
            git_branch = ?,
            source_session_id = ?,
            source_version = ?,
            file_path = ?,
            file_size = ?,
            file_mtime = ?,
            file_hash = ?,
            last_sync_at = ?
          WHERE id = ?
        `).run(
          parseResult.session.startedAt,
          parseResult.session.endedAt,
          parseResult.session.status,
          parseResult.session.metrics.messageCount,
          parseResult.session.metrics.userMessageCount,
          outputTokens,
          inputTokens,
          cacheReadTokens,
          cacheWriteTokens,
          reasoningTokens,
          totalTokens,
          parseResult.session.metrics.hasToolCalls ? 1 : 0,
          parseResult.session.metrics.parserMalformedLines,
          parseResult.session.metrics.isTruncated ? 1 : 0,
          parseResult.session.metrics.terminationStatus || '',
          parseResult.session.name || '',
          parseResult.session.userNamed ? 1 : 0,
          parseResult.session.recap || null,
          parseResult.session.recapAt || null,
          parseResult.session.project,
          parseResult.session.rootSessionId || null,
          parseResult.session.parentSessionId || null,
          parseResult.session.relationshipType || 'root',
          parseResult.session.cwd || null,
          parseResult.session.gitBranch || null,
          parseResult.session.sourceSessionId || null,
          parseResult.session.sourceVersion || null,
          sourceFile || parseResult.session.id,
          fileSize,
          fileMtime,
          cacheFileHash,
          lastSyncAt,
          parseResult.session.id
        );
        sessionsUpdated++;
      } else {
        // Insert new session
        cachedStatement(database, `
          INSERT INTO sessions (
            id, source, project, name, user_named, recap, recap_at, started_at, ended_at, status,
            root_session_id, parent_session_id, relationship_type,
            message_count, user_message_count, total_output_tokens, total_input_tokens,
            total_cache_read_tokens, total_cache_write_tokens, total_reasoning_tokens, total_tokens,
            has_tool_calls,
            parser_malformed_lines, is_truncated, termination_status,
            file_path, file_size, file_mtime, file_hash, last_sync_at,
            cwd, git_branch, source_session_id, source_version
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          parseResult.session.id,
          parseResult.session.source,
          parseResult.session.project,
          parseResult.session.name || '',
          parseResult.session.userNamed ? 1 : 0,
          parseResult.session.recap || null,
          parseResult.session.recapAt || null,
          parseResult.session.startedAt,
          parseResult.session.endedAt,
          parseResult.session.status,
          parseResult.session.rootSessionId || null,
          parseResult.session.parentSessionId || null,
          parseResult.session.relationshipType || 'root',
          parseResult.session.metrics.messageCount,
          parseResult.session.metrics.userMessageCount,
          outputTokens,
          inputTokens,
          cacheReadTokens,
          cacheWriteTokens,
          reasoningTokens,
          totalTokens,
          parseResult.session.metrics.hasToolCalls ? 1 : 0,
          parseResult.session.metrics.parserMalformedLines,
          parseResult.session.metrics.isTruncated ? 1 : 0,
          parseResult.session.metrics.terminationStatus || '',
          sourceFile || parseResult.session.id,
          fileSize,
          fileMtime,
          cacheFileHash,
          lastSyncAt,
          parseResult.session.cwd || null,
          parseResult.session.gitBranch || null,
          parseResult.session.sourceSessionId || null,
          parseResult.session.sourceVersion || null
        );
        sessionsInserted++;
      }

      insertDailyTokenRows(database, dailyTokenRows);

      // Insert messages with stable IDs
      // ID priority: message.id (from parser) → deterministic fallback "${sessionId}:${ordinal}"
      const insertMessage = cachedStatement(database, INSERT_MESSAGE_SQL);
      for (const message of parseResult.messages) {
        insertMessage.run(...messageParams(parseResult.session.id, message, toolOrdinals.has(message.ordinal)));
        messagesInserted++;
      }

      // Insert tool_calls and tool_result_events
      const insertToolCall = cachedStatement(database, INSERT_TOOL_CALL_SQL);
      const insertResultEvent = cachedStatement(database, INSERT_RESULT_EVENT_SQL);
      const insertSubagentLink = cachedStatement(database, INSERT_SUBAGENT_LINK_SQL);

      for (const activity of parseResult.activities) {
        if (activity.type !== 'tool_call') continue;

        const insertResult = insertToolCall.run(...toolCallParams(parseResult.session.id, activity));
        toolCallsInserted++;

        // Insert each result event linked to this tool call
        for (const re of activity.resultEvents) {
          insertResultEvent.run(...resultEventParams(insertResult.lastInsertRowid, re));
          toolResultEventsInserted++;
        }
      }

      for (const activity of parseResult.activities) {
        if (activity.type !== 'subagent_link') continue;
        insertSubagentLink.run(...subagentLinkParams(parseResult.session.id, activity));
      }

      if (options?.cursor) upsertIngestFileCursor(database, options.cursor);
    });

    writeTransaction();

    // Emit SSE events for real-time frontend invalidation (outside transaction)
    if (existing) {
      sseManager.emit('session_updated', {
        sessionId: parseResult.session.id,
        source: parseResult.session.source,
      });
    } else {
      sseManager.emit('session_created', {
        sessionId: parseResult.session.id,
        source: parseResult.session.source,
      });
    }

  } catch (err) {
    errors.push(err instanceof Error ? err.message : 'Unknown error');
  }

  return {
    sessionsInserted,
    sessionsUpdated,
    messagesInserted,
    toolCallsInserted,
    toolResultEventsInserted,
    errors
  };
}

export function appendSessionDeltaToDatabase(
  delta: IncrementalParseDelta,
  db: Database.Database,
  sourceFile: string,
  decision: Extract<CursorDecision, { type: 'incremental_append' }>
): SyncResult {
  const errors: string[] = [];
  let sessionsInserted = 0;
  let sessionsUpdated = 0;
  let messagesInserted = 0;
  let toolCallsInserted = 0;
  let toolResultEventsInserted = 0;

  try {
    const lastSyncAt = new Date().toISOString();
    const sessionId = delta.sessionId;
    const existingSession = cachedStatement(db, 'SELECT id, project FROM sessions WHERE id = ?')
      .get(sessionId) as { id: string; project: string | null } | undefined;
    const projectPatch =
      delta.sessionPatch.project && delta.sessionPatch.project !== 'default'
        ? delta.sessionPatch.project
        : '';
    const effectiveProject = projectPatch || existingSession?.project || 'default';
    const toolOrdinals = toolCallOrdinals(delta.toolCalls);
    let insertedUserMessages = 0;
    let insertedInputTokens = 0;
    let insertedOutputTokens = 0;
    let insertedCacheReadTokens = 0;
    let insertedCacheWriteTokens = 0;
    let insertedReasoningTokens = 0;
    let insertedTotalTokens = 0;
    const insertedDailyRows = new Map<string, DailyTokenRollupRow>();

    const writeTransaction = db.transaction(() => {
      if (existingSession) {
        cachedStatement(db, `
          UPDATE sessions SET
            project = COALESCE(NULLIF(?, ''), project),
            name = CASE
              WHEN ? <> '' THEN ?
              WHEN (name IS NULL OR name = '') THEN COALESCE(NULLIF(?, ''), name)
              ELSE name
            END,
            user_named = MAX(user_named, ?),
            recap = COALESCE(?, recap),
            recap_at = COALESCE(?, recap_at),
            started_at = COALESCE(started_at, ?),
            ended_at = COALESCE(?, ended_at),
            relationship_type = COALESCE(?, relationship_type),
            parent_session_id = COALESCE(?, parent_session_id),
            root_session_id = COALESCE(?, root_session_id),
            status = COALESCE(?, status),
            cwd = COALESCE(?, cwd),
            git_branch = COALESCE(?, git_branch),
            source_session_id = COALESCE(?, source_session_id),
            source_version = COALESCE(?, source_version),
            file_path = ?,
            file_size = ?,
            file_mtime = ?,
            last_sync_at = ?
          WHERE id = ?
        `).run(
          projectPatch,
          // A title record in the delta (a /rename) replaces the name.
          delta.sessionPatch.name || '',
          delta.sessionPatch.name || '',
          // A session whose first sync had no user message gets its name here.
          PROVIDERS[delta.sourceType].sessionName?.(delta.messages) ?? '',
          // A /rename stays: a later title record of lower rank does not reach the patch.
          delta.sessionPatch.userNamed ? 1 : 0,
          delta.sessionPatch.recap || null,
          delta.sessionPatch.recapAt || null,
          delta.sessionPatch.startedAt || null,
          delta.sessionPatch.endedAt || null,
          delta.sessionPatch.relationshipType || null,
          delta.sessionPatch.parentSessionId || null,
          delta.sessionPatch.rootSessionId || null,
          delta.sessionPatch.status || null,
          delta.sessionPatch.cwd || null,
          delta.sessionPatch.gitBranch || null,
          delta.sessionPatch.sourceSessionId || null,
          delta.sessionPatch.sourceVersion || null,
          sourceFile,
          decision.snapshot.size,
          decision.snapshot.mtimeIso,
          lastSyncAt,
          sessionId
        );
        sessionsUpdated++;
      } else {
        cachedStatement(db, `
          INSERT INTO sessions (
            id, source, project, user_named, recap, recap_at, started_at, ended_at, status,
            message_count, user_message_count, total_output_tokens, total_input_tokens,
            has_tool_calls, parser_malformed_lines, is_truncated,
            file_path, file_size, file_mtime, last_sync_at,
            cwd, git_branch, source_session_id, source_version
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          sessionId,
          delta.sourceType,
          projectPatch || 'default',
          delta.sessionPatch.userNamed ? 1 : 0,
          delta.sessionPatch.recap || null,
          delta.sessionPatch.recapAt || null,
          delta.sessionPatch.startedAt || null,
          delta.sessionPatch.endedAt || null,
          delta.sessionPatch.status || 'idle',
          0,
          0,
          0,
          0,
          0,
          0,
          delta.metricsDelta.isTruncated ? 1 : 0,
          sourceFile,
          decision.snapshot.size,
          decision.snapshot.mtimeIso,
          lastSyncAt,
          delta.sessionPatch.cwd || null,
          delta.sessionPatch.gitBranch || null,
          delta.sessionPatch.sourceSessionId || sessionId,
          delta.sessionPatch.sourceVersion || null
        );
        sessionsInserted++;
      }

      const insertMessage = cachedStatement(db, INSERT_MESSAGE_IF_NEW_SQL);

      for (const message of delta.messages) {
        const result = insertMessage.run(...messageParams(sessionId, message, toolOrdinals.has(message.ordinal)));
        messagesInserted += result.changes;
        if (result.changes > 0) {
          if (message.role === 'user') insertedUserMessages++;
          const usage = message.tokenUsage;
          if (usage) {
            insertedInputTokens += usage.inputTokens;
            insertedOutputTokens += usage.outputTokens;
            insertedCacheReadTokens += usage.cacheReadTokens ?? 0;
            insertedCacheWriteTokens += usage.cacheWriteTokens ?? 0;
            insertedReasoningTokens += usage.reasoningTokens ?? 0;
            insertedTotalTokens += tokenUsageTotal(usage);
            addDailyTokenRollup(insertedDailyRows, {
              sessionId,
              source: delta.sourceType,
              project: effectiveProject,
              timestamp: message.timestamp,
              fallbackTimestamp: decision.snapshot.mtimeIso,
              attribution: 'message',
              totals: normalizeTokenUsage(usage),
            });
          }
        }
      }

      const upsertToolCall = cachedStatement(db, UPSERT_TOOL_CALL_SQL);
      const insertResultEvent = cachedStatement(db, INSERT_RESULT_EVENT_IF_NEW_SQL);
      const getToolCallId = cachedStatement(db, `
        SELECT id FROM tool_calls WHERE session_id = ? AND tool_id = ?
      `);

      for (const toolCall of delta.toolCalls) {
        const result = upsertToolCall.run(...toolCallParams(sessionId, toolCall));
        toolCallsInserted += result.changes;
        const row = getToolCallId.get(sessionId, toolCall.id) as { id: number } | undefined;
        if (!row) continue;

        for (const event of toolCall.resultEvents) {
          const eventResult = insertResultEvent.run(...resultEventParams(row.id, event));
          toolResultEventsInserted += eventResult.changes;
        }
      }

      const updateToolCallStatus = cachedStatement(db, `
        UPDATE tool_calls SET status = ?, error = COALESCE(?, error) WHERE id = ?
      `);
      for (const event of delta.toolResultEvents) {
        const row = getToolCallId.get(sessionId, event.toolId) as { id: number } | undefined;
        // A result for a tool call that is not stored: the full parser drops it too.
        if (!row) continue;
        if (event.status) updateToolCallStatus.run(event.status, event.error ?? null, row.id);
        const eventResult = insertResultEvent.run(...resultEventParams(row.id, event.event));
        toolResultEventsInserted += eventResult.changes;
      }

      const insertSubagentLink = cachedStatement(db, INSERT_SUBAGENT_LINK_IF_NEW_SQL);
      for (const link of delta.subagentLinks) {
        insertSubagentLink.run(...subagentLinkParams(sessionId, link));
      }

      // A delta replayed on the cursor it produced must not count its tokens
      // twice. The state is opaque, so compare it as stored JSON.
      const newProviderState = JSON.stringify(delta.cursorUpdate.state);
      const existingCursor = cachedStatement(db, `
        SELECT provider_state
        FROM ingest_file_cursors
        WHERE source_type = ? AND file_path = ?
      `).get(delta.sourceType, sourceFile) as { provider_state: string | null } | undefined;
      const cursorAdvanced = !existingCursor || existingCursor.provider_state !== newProviderState;
      const parserTotalDelta = delta.metricsDelta.totalTokens
        ?? delta.metricsDelta.totalInputTokens
          + delta.metricsDelta.totalOutputTokens
          + (delta.metricsDelta.totalCacheReadTokens ?? 0)
          + (delta.metricsDelta.totalCacheWriteTokens ?? 0)
          + (delta.metricsDelta.totalReasoningTokens ?? 0);
      const tokenInputDelta = cursorAdvanced ? delta.metricsDelta.totalInputTokens : insertedInputTokens;
      const tokenOutputDelta = cursorAdvanced ? delta.metricsDelta.totalOutputTokens : insertedOutputTokens;
      const tokenCacheReadDelta = cursorAdvanced ? (delta.metricsDelta.totalCacheReadTokens ?? 0) : insertedCacheReadTokens;
      const tokenCacheWriteDelta = cursorAdvanced ? (delta.metricsDelta.totalCacheWriteTokens ?? 0) : insertedCacheWriteTokens;
      const tokenReasoningDelta = cursorAdvanced ? (delta.metricsDelta.totalReasoningTokens ?? 0) : insertedReasoningTokens;
      const tokenTotalDelta = cursorAdvanced ? parserTotalDelta : insertedTotalTokens;
      const dailyRows = cursorAdvanced
        ? buildDailyTokenRowsForDelta(delta, effectiveProject, decision.snapshot.mtimeIso)
        : [...insertedDailyRows.values()];

      cachedStatement(db, `
        UPDATE sessions SET
          message_count = message_count + ?,
          user_message_count = user_message_count + ?,
          total_output_tokens = COALESCE(total_output_tokens, 0) + ?,
          total_input_tokens = COALESCE(total_input_tokens, 0) + ?,
          total_cache_read_tokens = COALESCE(total_cache_read_tokens, 0) + ?,
          total_cache_write_tokens = COALESCE(total_cache_write_tokens, 0) + ?,
          total_reasoning_tokens = COALESCE(total_reasoning_tokens, 0) + ?,
          total_tokens = COALESCE(total_tokens, 0) + ?,
          has_tool_calls = CASE WHEN ? THEN 1 ELSE has_tool_calls END,
          is_truncated = CASE WHEN ? THEN 1 ELSE is_truncated END,
          parser_malformed_lines = parser_malformed_lines + ?
        WHERE id = ?
      `).run(
        messagesInserted,
        insertedUserMessages,
        tokenOutputDelta,
        tokenInputDelta,
        tokenCacheReadDelta,
        tokenCacheWriteDelta,
        tokenReasoningDelta,
        tokenTotalDelta,
        toolCallsInserted > 0 || toolResultEventsInserted > 0 || delta.toolResultEvents.length > 0 ? 1 : 0,
        delta.metricsDelta.isTruncated ? 1 : 0,
        cursorAdvanced ? delta.metricsDelta.parserMalformedLines : 0,
        sessionId
      );

      addDailyTokenRows(db, dailyRows);
      // The session project can change (the cwd moves). A full parse writes
      // every daily row with the final project, so do the same here.
      cachedStatement(db, `
        UPDATE session_token_daily SET project = ? WHERE session_id = ? AND project != ?
      `).run(effectiveProject, sessionId, effectiveProject);

      upsertIngestFileCursor(db, {
        sourceType: delta.sourceType,
        filePath: sourceFile,
        sessionId,
        snapshot: decision.snapshot,
        providerState: delta.cursorUpdate.state,
        lastMessageOrdinal: delta.cursorUpdate.lastMessageOrdinal,
        lastTurnIndex: delta.cursorUpdate.lastTurnIndex,
        fallbackReason: null,
      });
    });

    writeTransaction();

    sseManager.emit('session_updated', {
      sessionId,
      source: delta.sourceType,
    });
  } catch (err) {
    errors.push(err instanceof Error ? err.message : 'Unknown error');
  }

  return {
    sessionsInserted,
    sessionsUpdated,
    messagesInserted,
    toolCallsInserted,
    toolResultEventsInserted,
    errors,
  };
}
