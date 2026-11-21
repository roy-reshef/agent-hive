import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import {
  appendSessionDeltaToDatabase,
  readFileSnapshotWithIdentity,
  writeSessionToDatabase,
  type CursorDecision,
  type IngestFileCursor,
} from '@/ingest/sync';
import type { IncrementalParseDelta, ParseResult } from '@/ingest/parser/types';
import { claudeCodeProvider } from '@/ingest/providers/claude-code';

/** The parser version sync stores for Claude Code files. */
const PARSER_CACHE_VERSION = claudeCodeProvider.parserVersion;

describe('incremental sync append writer', () => {
  let db: Database.Database;
  let tempDir: string;
  let filePath: string;

  beforeEach(() => {
    db = createTestDb();
    tempDir = mkdtempSync(join(tmpdir(), 'sync-incremental-write-'));
    filePath = join(tempDir, 'session.jsonl');
    writeFileSync(filePath, '{"type":"seed"}\n{"type":"append"}\n');
    seedSession(db, 'append-session', filePath);
  });

  afterEach(() => {
    db.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('appends messages and remains idempotent when the same delta is replayed', () => {
    const delta = makeDelta();
    const decision = makeDecision(delta);

    const first = appendSessionDeltaToDatabase(delta, db, filePath, decision);
    const second = appendSessionDeltaToDatabase(delta, db, filePath, decision);

    expect(first.errors).toEqual([]);
    expect(second.errors).toEqual([]);
    expect(rowCount('messages')).toBe(3);
    expect(rowCount('tool_calls')).toBe(1);
    expect(rowCount('tool_result_events')).toBe(1);
    expect(rowCount('subagent_links')).toBe(1);
    expect(cursorRow().provider_state).toBe(JSON.stringify(delta.cursorUpdate.state));
    expect(sessionRow().message_count).toBe(3);
    expect(sessionRow().total_input_tokens).toBe(2);
    expect(sessionRow().total_output_tokens).toBe(4);
    expect(sessionRow().total_tokens).toBe(6);
    expect(dailyTokenRows()).toEqual([
      {
        usage_date: '2026-05-15',
        attribution: 'message',
        input_tokens: 2,
        output_tokens: 4,
        cache_read_tokens: 0,
        reasoning_tokens: 0,
        total_tokens: 6,
      },
    ]);
  });

  it('applies parser token deltas that are not attached to inserted messages idempotently', () => {
    const size = statSync(filePath).size;
    const delta = makeDelta({
      messages: [],
      toolCalls: [],
      toolResultEvents: [],
      subagentLinks: [],
      metricsDelta: {
        messageCount: 0,
        userMessageCount: 0,
        totalInputTokens: 1200,
        totalOutputTokens: 34,
        totalCacheReadTokens: 300,
        totalCacheWriteTokens: 0,
        totalReasoningTokens: 21,
        totalTokens: 1234,
        hasToolCalls: false,
        parserMalformedLines: 0,
      },
      cursorUpdate: {
        state: { offset: size, line: 2 },
        lastMessageOrdinal: 0,
        lastTurnIndex: 0,
      },
    });

    const first = appendSessionDeltaToDatabase(delta, db, filePath, makeDecision(delta));
    const second = appendSessionDeltaToDatabase(delta, db, filePath, makeDecision(delta));

    expect(first.errors).toEqual([]);
    expect(second.errors).toEqual([]);
    expect(sessionRow()).toMatchObject({
      message_count: 1,
      total_input_tokens: 1200,
      total_output_tokens: 34,
      total_cache_read_tokens: 300,
      total_reasoning_tokens: 21,
      total_tokens: 1234,
    });
    expect(dailyTokenRows()).toEqual([
      {
        usage_date: '2026-05-15',
        attribution: 'session',
        input_tokens: 1200,
        output_tokens: 34,
        cache_read_tokens: 300,
        reasoning_tokens: 21,
        total_tokens: 1234,
      },
    ]);
  });

  it('reconciles full-parse event rollups with larger session totals', () => {
    const parseResult: ParseResult = {
      session: {
        id: 'total-residual-session',
        source: 'claude-code',
        project: 'test',
        startedAt: '2026-05-14T00:00:00.000Z',
        endedAt: '2026-05-15T00:00:00.000Z',
        status: 'idle',
        sourceSessionId: 'total-residual-session',
        metrics: {
          messageCount: 0,
          userMessageCount: 0,
          inputTokens: 5000,
          outputTokens: 500,
          cacheReadTokens: 1000,
          cacheWriteTokens: 0,
          reasoningTokens: 200,
          totalTokens: 5500,
          hasToolCalls: false,
          parserMalformedLines: 0,
          isTruncated: false,
        },
        turns: [],
      },
      messages: [],
      activities: [],
      tokenEvents: [
        {
          timestamp: '2026-05-15T00:00:00.000Z',
          attribution: 'event',
          usage: {
            inputTokens: 1000,
            outputTokens: 100,
            cacheReadTokens: 200,
            reasoningTokens: 50,
            totalTokens: 1100,
            usageSemantics: 'overlap',
          },
        },
      ],
      errors: [],
      warnings: [],
    };

    const result = writeSessionToDatabase(parseResult, db);

    expect(result.errors).toEqual([]);
    const rows = db.prepare(`
      SELECT usage_date, attribution, input_tokens, output_tokens, cache_read_tokens, reasoning_tokens, total_tokens
      FROM session_token_daily
      WHERE session_id = ?
      ORDER BY usage_date ASC
    `).all('total-residual-session') as Array<{
      usage_date: string;
      attribution: string;
      input_tokens: number;
      output_tokens: number;
      cache_read_tokens: number;
      reasoning_tokens: number;
      total_tokens: number;
    }>;

    expect(rows).toEqual([
      {
        usage_date: '2026-05-14',
        attribution: 'session',
        input_tokens: 4000,
        output_tokens: 400,
        cache_read_tokens: 800,
        reasoning_tokens: 150,
        total_tokens: 4400,
      },
      {
        usage_date: '2026-05-15',
        attribution: 'event',
        input_tokens: 1000,
        output_tokens: 100,
        cache_read_tokens: 200,
        reasoning_tokens: 50,
        total_tokens: 1100,
      },
    ]);
  });

  it('normalizes timezone-bearing message timestamps before daily attribution', () => {
    const parseResult: ParseResult = {
      session: {
        id: 'timezone-token-session',
        source: 'claude-code',
        project: 'test',
        startedAt: '2026-05-15T23:30:00-05:00',
        endedAt: '2026-05-15T23:30:00-05:00',
        status: 'idle',
        sourceSessionId: 'timezone-token-session',
        metrics: {
          messageCount: 1,
          userMessageCount: 0,
          hasToolCalls: false,
          parserMalformedLines: 0,
          isTruncated: false,
        },
        turns: [],
      },
      messages: [
        {
          id: 'timezone-token-session:0',
          ordinal: 0,
          role: 'assistant',
          content: 'timezone response',
          timestamp: '2026-05-15T23:30:00-05:00',
          tokenUsage: {
            inputTokens: 1,
            outputTokens: 2,
            totalTokens: 3,
          },
          sourceMetadata: {
            sourceType: 'claude-code',
            sourceFile: 'timezone.jsonl',
            sourceLine: 1,
          },
        },
      ],
      activities: [],
      errors: [],
      warnings: [],
    };

    const result = writeSessionToDatabase(parseResult, db);

    expect(result.errors).toEqual([]);
    const row = db.prepare(`
      SELECT usage_date, total_tokens
      FROM session_token_daily
      WHERE session_id = ?
    `).get('timezone-token-session') as { usage_date: string; total_tokens: number };

    expect(row).toEqual({
      usage_date: '2026-05-16',
      total_tokens: 3,
    });
  });

  // WHY per model: a session can switch models, and each model has its own price.
  it('keeps one daily row per model in a full parse', () => {
    const message = (ordinal: number, model: string, inputTokens: number, outputTokens: number) => ({
      id: `model-split-session:${ordinal}`,
      ordinal,
      role: 'assistant' as const,
      content: 'reply',
      timestamp: `2026-05-15T10:0${ordinal}:00.000Z`,
      model,
      tokenUsage: { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens },
      sourceMetadata: { sourceType: 'claude-code' as const, sourceFile: 'split.jsonl', sourceLine: ordinal + 1 },
    });
    const parseResult: ParseResult = {
      session: {
        id: 'model-split-session',
        source: 'claude-code',
        project: 'test',
        startedAt: '2026-05-15T10:00:00.000Z',
        endedAt: '2026-05-15T10:02:00.000Z',
        status: 'idle',
        sourceSessionId: 'model-split-session',
        metrics: { messageCount: 3, userMessageCount: 0, hasToolCalls: false, parserMalformedLines: 0, isTruncated: false },
        turns: [],
      },
      messages: [
        message(0, 'claude-opus-5-5', 10, 5),
        message(1, 'claude-haiku-5-5', 3, 1),
        message(2, 'claude-opus-5-5', 1, 1),
      ],
      activities: [],
      errors: [],
      warnings: [],
    };

    expect(writeSessionToDatabase(parseResult, db).errors).toEqual([]);
    expect(modelRows('model-split-session')).toEqual([
      { model: 'claude-haiku-5-5', attribution: 'message', input_tokens: 3, output_tokens: 1, total_tokens: 4 },
      { model: 'claude-opus-5-5', attribution: 'message', input_tokens: 11, output_tokens: 6, total_tokens: 17 },
    ]);
  });

  it('adds appended tokens to the row of their model', () => {
    const base = makeDelta();
    const delta = makeDelta({
      messages: [
        { ...base.messages[1], id: 'append-session:1', ordinal: 1, model: 'claude-opus-5-5', tokenUsage: { inputTokens: 2, outputTokens: 4 } },
        { ...base.messages[1], id: 'append-session:2', ordinal: 2, model: 'claude-haiku-5-5', tokenUsage: { inputTokens: 1, outputTokens: 1 } },
        { ...base.messages[1], id: 'append-session:3', ordinal: 3, model: 'claude-opus-5-5', tokenUsage: { inputTokens: 5, outputTokens: 0 } },
      ],
    });

    expect(appendSessionDeltaToDatabase(delta, db, filePath, makeDecision(delta)).errors).toEqual([]);
    expect(modelRows('append-session')).toEqual([
      { model: 'claude-haiku-5-5', attribution: 'message', input_tokens: 1, output_tokens: 1, total_tokens: 2 },
      { model: 'claude-opus-5-5', attribution: 'message', input_tokens: 7, output_tokens: 4, total_tokens: 11 },
    ]);
  });

  it('does not overwrite an existing project when an append delta has no project patch', () => {
    db.prepare(`UPDATE sessions SET project = ? WHERE id = ?`)
      .run('/Users/example/Work/project-with-hyphen', 'append-session');
    const delta = makeDelta({
      sessionPatch: {
        endedAt: '2026-05-15T00:00:02.000Z',
        status: 'idle',
      },
    });

    const result = appendSessionDeltaToDatabase(delta, db, filePath, makeDecision(delta));

    const row = db.prepare(`
      SELECT project
      FROM sessions
      WHERE id = ?
    `).get('append-session') as { project: string };
    expect(result.errors).toEqual([]);
    expect(row.project).toBe('/Users/example/Work/project-with-hyphen');
  });

  it('inserts a result event under an existing tool call', () => {
    seedExistingToolCall(db, 'append-session', 'call-existing');
    const delta = makeDelta({
      messages: [],
      toolCalls: [],
      toolResultEvents: [
        {
          toolId: 'call-existing',
          event: {
            type: 'result_event',
            content: 'existing result',
            isPartial: false,
            timestamp: '2026-05-15T00:00:03.000Z',
          },
        },
      ],
      subagentLinks: [],
      cursorUpdate: {
        state: { offset: statSync(filePath).size, line: 2 },
        lastMessageOrdinal: 0,
        lastTurnIndex: 0,
      },
    });

    const result = appendSessionDeltaToDatabase(delta, db, filePath, makeDecision(delta));

    const event = db.prepare(`
      SELECT tre.content, tc.tool_id
      FROM tool_result_events tre
      JOIN tool_calls tc ON tc.id = tre.tool_call_id
    `).get() as { content: string; tool_id: string };
    expect(result.errors).toEqual([]);
    expect(event).toEqual({ content: 'existing result', tool_id: 'call-existing' });
  });

  it('does not advance the cursor when the append transaction fails', () => {
    const before = cursorRow().provider_state;
    // An invalid category fails the tool_calls CHECK (a plain upsert, not
    // INSERT OR IGNORE), so the whole transaction rolls back.
    const delta = makeDelta({
      messages: [],
      toolCalls: [
        { type: 'tool_call', id: 'call-bad', name: 'Bash', category: 'Bogus' as never, inputJson: '{}', resultEvents: [], status: 'success', messageOrdinal: 0 },
      ],
      toolResultEvents: [],
      subagentLinks: [],
      cursorUpdate: {
        state: { offset: statSync(filePath).size, line: 2 },
        lastMessageOrdinal: 1,
        lastTurnIndex: 1,
      },
    });

    const result = appendSessionDeltaToDatabase(delta, db, filePath, makeDecision(delta));

    expect(result.errors.length).toBeGreaterThan(0);
    expect(cursorRow().provider_state).toBe(before);
    expect(rowCount('messages')).toBe(1);
  });

  it('ignores a result for a tool call that is not stored, as the full parser does', () => {
    const delta = makeDelta({
      messages: [],
      toolCalls: [],
      toolResultEvents: [
        { toolId: 'missing-call', event: { type: 'result_event', content: 'nowhere', isPartial: false }, status: 'success' },
      ],
      subagentLinks: [],
    });

    const result = appendSessionDeltaToDatabase(delta, db, filePath, makeDecision(delta));

    expect(result.errors).toEqual([]);
    expect(rowCount('tool_result_events')).toBe(0);
  });

  function createTestDb(): Database.Database {
    const database = new Database(':memory:');
    database.pragma('journal_mode = WAL');
    const schema = readFileSync(join(process.cwd(), 'ingest', 'db', 'schema.sql'), 'utf-8');
    database.exec(schema);
    return database;
  }

  function seedSession(database: Database.Database, sessionId: string, sourceFile: string) {
    const snapshot = readFileSnapshotWithIdentity(sourceFile)!;
    database.prepare(`
      INSERT INTO sessions (
        id, source, project, status, message_count, user_message_count,
        total_output_tokens, total_input_tokens, has_tool_calls, file_path,
        file_size, file_mtime, last_sync_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sessionId,
      'claude-code',
      'test',
      'idle',
      1,
      1,
      0,
      0,
      0,
      sourceFile,
      snapshot.size,
      snapshot.mtimeIso,
      '2026-05-15T00:00:00.000Z'
    );
    database.prepare(`
      INSERT INTO messages (
        id, session_id, ordinal, role, content, source_file, turn_id, turn_index, is_real_user_input
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(`${sessionId}:0`, sessionId, 0, 'user', 'seed', sourceFile, 'turn-0', 0, 1);
    database.prepare(`
      INSERT INTO ingest_file_cursors (
        source_type, file_path, session_id, file_size, file_mtime, file_inode,
        file_device, parser_version, provider_state,
        last_message_ordinal, last_turn_index, last_success_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'claude-code',
      sourceFile,
      sessionId,
      snapshot.size,
      snapshot.mtimeIso,
      snapshot.inode,
      snapshot.device,
      PARSER_CACHE_VERSION,
      JSON.stringify({ offset: 16, line: 1 }),
      0,
      0,
      '2026-05-15T00:00:00.000Z'
    );
  }

  function seedExistingToolCall(database: Database.Database, sessionId: string, toolId: string) {
    database.prepare(`
      INSERT INTO tool_calls (
        session_id, message_ordinal, tool_id, name, category, input_json, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(sessionId, 0, toolId, 'bash', 'Bash', '{}', 'pending');
  }

  function makeDelta(overrides: Partial<IncrementalParseDelta> = {}): IncrementalParseDelta {
    const size = statSync(filePath).size;
    return {
      sessionId: 'append-session',
      sourceType: 'claude-code',
      messages: [
        {
          id: 'append-session:1',
          ordinal: 1,
          role: 'user',
          content: 'next request',
          timestamp: '2026-05-15T00:00:01.000Z',
          turnId: 'turn-1',
          turnIndex: 1,
          isRealUserInput: true,
          tokenUsage: { inputTokens: 2, outputTokens: 0 },
          sourceMetadata: { sourceType: 'claude-code', sourceFile: filePath, sourceLine: 2 },
        },
        {
          id: 'append-session:2',
          ordinal: 2,
          role: 'assistant',
          content: '',
          timestamp: '2026-05-15T00:00:02.000Z',
          turnId: 'turn-1',
          turnIndex: 1,
          isRealUserInput: false,
          tokenUsage: { inputTokens: 0, outputTokens: 4 },
          sourceMetadata: { sourceType: 'claude-code', sourceFile: filePath, sourceLine: 3 },
        },
      ],
      toolCalls: [
        {
          type: 'tool_call',
          id: 'call-append',
          name: 'spawn_agent',
          category: 'Agent',
          inputJson: '{}',
          resultEvents: [
            {
              type: 'result_event',
              content: 'spawned child',
              isPartial: false,
              timestamp: '2026-05-15T00:00:02.500Z',
            },
          ],
          status: 'success',
          messageOrdinal: 2,
          sourceLine: 3,
        },
      ],
      toolResultEvents: [],
      subagentLinks: [
        {
          type: 'subagent_link',
          subagentSessionId: 'child-append',
          subagentSource: 'claude-code',
          relationship: 'spawned',
          messageOrdinal: 2,
        },
      ],
      sessionPatch: {
        project: 'test',
        endedAt: '2026-05-15T00:00:02.000Z',
        status: 'idle',
      },
      metricsDelta: {
        messageCount: 2,
        userMessageCount: 1,
        totalInputTokens: 2,
        totalOutputTokens: 4,
        hasToolCalls: true,
        parserMalformedLines: 0,
      },
      cursorUpdate: {
        state: { offset: size, line: 2 },
        lastMessageOrdinal: 2,
        lastTurnIndex: 1,
      },
      errors: [],
      warnings: [],
      ...overrides,
    };
  }

  function makeDecision(
    delta: IncrementalParseDelta
  ): Extract<CursorDecision, { type: 'incremental_append' }> {
    const snapshot = readFileSnapshotWithIdentity(filePath)!;
    return {
      type: 'incremental_append',
      cursor: {
        sourceType: 'claude-code',
        filePath,
        sessionId: delta.sessionId,
        fileSize: 16,
        fileMtime: snapshot.mtimeIso,
        fileInode: snapshot.inode,
        fileDevice: snapshot.device,
        parserVersion: PARSER_CACHE_VERSION,
        providerState: { offset: 16, line: 1 },
        lastMessageOrdinal: 0,
        lastTurnIndex: 0,
        lastSuccessAt: '2026-05-15T00:00:00.000Z',
        lastFallbackReason: null,
      } satisfies IngestFileCursor,
      snapshot,
      state: { offset: 16, line: 1 },
      startOrdinal: 1,
      startTurnIndex: 0,
    };
  }

  function rowCount(table: string): number {
    return (db.prepare(`SELECT COUNT(*) as count FROM ${table}`).get() as { count: number }).count;
  }

  function cursorRow() {
    return db.prepare(`
      SELECT provider_state
      FROM ingest_file_cursors
      WHERE source_type = 'claude-code' AND file_path = ?
    `).get(filePath) as { provider_state: string | null };
  }

  function sessionRow() {
    return db.prepare(`
      SELECT
        message_count,
        total_input_tokens,
        total_output_tokens,
        total_cache_read_tokens,
        total_cache_write_tokens,
        total_reasoning_tokens,
        total_tokens
      FROM sessions
      WHERE id = ?
    `).get('append-session') as {
      message_count: number;
      total_input_tokens: number;
      total_output_tokens: number;
      total_cache_read_tokens: number;
      total_cache_write_tokens: number;
      total_reasoning_tokens: number;
      total_tokens: number;
    };
  }

  /** The daily rows of one session, one per model (all on one day in these tests). */
  function modelRows(sessionId: string) {
    return db.prepare(`
      SELECT model, attribution, input_tokens, output_tokens, total_tokens
      FROM session_token_daily
      WHERE session_id = ?
      ORDER BY model
    `).all(sessionId);
  }

  function dailyTokenRows() {
    return db.prepare(`
      SELECT
        usage_date,
        attribution,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        reasoning_tokens,
        total_tokens
      FROM session_token_daily
      WHERE session_id = ?
      ORDER BY usage_date
    `).all('append-session') as Array<{
      usage_date: string;
      attribution: string;
      input_tokens: number;
      output_tokens: number;
      cache_read_tokens: number;
      reasoning_tokens: number;
      total_tokens: number;
    }>;
  }
});
