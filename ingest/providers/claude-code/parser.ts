/**
 * Claude Code JSONL Parser
 *
 * Parses Claude Code session files from JSONL format into canonical trace model.
 * Supports DAG/fork/continuation resolution, streaming UUID dedup, compact/system
 * boundary handling, and subagent mapping.
 *
 * @module ingest/providers/claude-code/parser
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  TraceSession,
  TraceMessage,
  TraceToolCall,
  TraceToolResultEvent,
  TraceThinkingBlock,
  TraceActivity,
  MessageRole,
  SourceMetadata,
  TokenUsage,
} from '@/types/trace';
import {
  IncrementalParseDelta,
  IncrementalParseOptions,
  ParseResult,
  ParseError,
  SessionContext,
} from '../../parser/types';
import { readJsonlRecords } from '../jsonl-records';
import { tokenUsageTotal } from '../../tokens';
import { pushRecentUuid, readClaudeCursorState, type ClaudeCursorState } from './cursor';
import type { ClaudeDAGNode, ClaudeJsonlLine } from './records';
import { inferClaudeToolCategory } from './tools';

type ClaudeSessionContext = SessionContext & {
  rootSessionId?: string;
  parentSessionId?: string;
  relationshipType?: 'root' | 'subagent' | 'fork' | 'continuation';
  sourceSessionId?: string;
  sourceVersion?: string;
};

/** Fast path: Claude writes these lines with `type` as the first key. */
const API_REQUEST_BLOB_PREFIX = '{"type":"api-request-blob"';

/**
 * Rank of the user's own name (/rename). A session with it is a mission.
 * WHY not agent-name: Claude Code writes it with the text of its own
 * ai-title when the user gave no name.
 */
const USER_TITLE_RANK = 3;

/** Records that name a session, highest priority first. */
const TITLE_RECORDS = [
  { type: 'custom-title', key: 'customTitle', rank: USER_TITLE_RANK }, // the user's /rename
  { type: 'agent-name', key: 'agentName', rank: 2 },
  { type: 'ai-title', key: 'aiTitle', rank: 1 }, // a title Claude Code made
] as const;

/**
 * The session title from one record, when the record names the session and
 * ranks at least as high as the current title.
 *
 * WHY ranks: Claude Code writes its own title (ai-title) and the user's
 * /rename (custom-title) to the same file. A later ai-title must not replace
 * a rename; a later rename replaces an earlier one.
 *
 * @param parsed      - One JSONL record
 * @param currentRank - Rank of the current title; 0 when there is none
 * @returns The title and its rank, or undefined to keep the current title
 */
export function nextClaudeTitle(parsed: ClaudeJsonlLine, currentRank: number): { title: string; rank: number } | undefined {
  const record = TITLE_RECORDS.find((candidate) => candidate.type === parsed.type);
  if (!record || record.rank < currentRank) return undefined;
  const value = (parsed as unknown as Record<string, unknown>)[record.key];
  if (typeof value !== 'string' || !value.trim()) return undefined;
  return { title: value.trim(), rank: record.rank };
}

/** The text Claude Code adds at the end of each recap. */
const RECAP_FOOTER = /\s*\(turn off recaps in \/config\)\s*$/;

/**
 * Claude's recap from one record, or undefined when the record is not one.
 *
 * WHAT: a system record with subtype away_summary, which Claude Code writes
 * when you come back to a session ("You want X. Your next step: Y."),
 * without its "(turn off recaps in /config)" footer.
 * WHY: the Missions page shows where each mission stands without a model call.
 *
 * @param parsed - One JSONL record
 */
export function claudeRecap(parsed: ClaudeJsonlLine): { text: string; at?: string } | undefined {
  const record = parsed as unknown as Record<string, unknown>;
  if (parsed.type !== 'system' || record.subtype !== 'away_summary' || typeof record.content !== 'string') return undefined;
  const text = record.content.replace(RECAP_FOOTER, '').trim();
  return text ? { text, at: parsed.timestamp } : undefined;
}

/** Content prefix of the system message the parser writes when a cron or a /loop wake-up runs. */
export const SCHEDULED_RUN_PREFIX = 'Scheduled task ran:';
/** That message: the prefix, the task id, and " (/loop)" for a /loop task. */
const SCHEDULED_RUN = /^Scheduled task ran: (\S+)( \(\/loop\))?$/;

/**
 * The system message text for one run of a scheduled task, or undefined when
 * the record is not one.
 *
 * WHAT: a system record with subtype scheduled_task_fire, which Claude Code
 * writes each time a cron (CronCreate) or a /loop wake-up fires; taskKind
 * "loop" marks a /loop. The text keeps the task id: "Scheduled task ran:
 * 6ffdcf28", or "Scheduled task ran: 6ffdcf28 (/loop)".
 * WHY: the Jobs tab shows when each cron and the /loop last ran. claude types
 * the prompt of the run as a meta user message, which the parser skips, so
 * this record is the only mark of the run.
 *
 * @param parsed - One JSONL record
 */
export function claudeScheduledRun(parsed: ClaudeJsonlLine): string | undefined {
  const record = parsed as unknown as Record<string, unknown>;
  if (parsed.type !== 'system' || record.subtype !== 'scheduled_task_fire') return undefined;
  if (typeof record.taskId !== 'string' || !record.taskId) return undefined;
  return `${SCHEDULED_RUN_PREFIX} ${record.taskId}${record.taskKind === 'loop' ? ' (/loop)' : ''}`;
}

/**
 * The task of a message that claudeScheduledRun wrote, or null for any other text.
 *
 * @param content - The content of a system message
 * @returns The task id, and true for a /loop task
 */
export function scheduledRunOf(content: string): { taskId: string; loop: boolean } | null {
  const match = content.match(SCHEDULED_RUN);
  return match ? { taskId: match[1], loop: Boolean(match[2]) } : null;
}

type ClaudeUsageRecord = NonNullable<ClaudeJsonlLine['message']>['usage'];

interface TokenAccumulator {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  reasoningTokens: number;
  totalTokens: number;
}

function createTokenAccumulator(): TokenAccumulator {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
  };
}

function coerceTokenCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : 0;
}

function normalizeClaudeTokenUsage(usage?: ClaudeUsageRecord): TokenUsage | undefined {
  if (!usage) return undefined;

  const inputTokens = coerceTokenCount(usage.input_tokens);
  const outputTokens = coerceTokenCount(usage.output_tokens);
  const cacheWriteTokens = coerceTokenCount(usage.cache_creation_input_tokens);
  const cacheReadTokens = coerceTokenCount(usage.cache_read_input_tokens);
  const totalTokens = inputTokens + outputTokens + cacheWriteTokens + cacheReadTokens;

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    totalTokens,
    usageSemantics: 'additive',
  };
}

function addTokenUsage(accumulator: TokenAccumulator, usage?: TokenUsage): void {
  if (!usage) return;

  accumulator.inputTokens += usage.inputTokens;
  accumulator.outputTokens += usage.outputTokens;
  accumulator.cacheReadTokens += usage.cacheReadTokens ?? 0;
  accumulator.cacheWriteTokens += usage.cacheWriteTokens ?? 0;
  accumulator.reasoningTokens += usage.reasoningTokens ?? 0;
  accumulator.totalTokens += tokenUsageTotal(usage);
}

function addUsageToDelta(delta: IncrementalParseDelta, usage?: TokenUsage): void {
  if (!usage) return;

  delta.metricsDelta.totalInputTokens += usage.inputTokens;
  delta.metricsDelta.totalOutputTokens += usage.outputTokens;
  delta.metricsDelta.totalCacheReadTokens = (delta.metricsDelta.totalCacheReadTokens ?? 0) + (usage.cacheReadTokens ?? 0);
  delta.metricsDelta.totalCacheWriteTokens = (delta.metricsDelta.totalCacheWriteTokens ?? 0) + (usage.cacheWriteTokens ?? 0);
  delta.metricsDelta.totalReasoningTokens = (delta.metricsDelta.totalReasoningTokens ?? 0) + (usage.reasoningTokens ?? 0);
  delta.metricsDelta.totalTokens = (delta.metricsDelta.totalTokens ?? 0) + tokenUsageTotal(usage);
}

// ============================================================================
// One Record Loop
// ============================================================================

/** A tool result whose tool call is not in this read. */
interface UnpairedResult {
  /** Which record gave it: a tool_result block, a task notification, or its queue-operation form. */
  kind: 'tool_result' | 'task_notification' | 'queued_notification';
  toolUseId?: string;
  line: number;
  event: TraceToolResultEvent;
  status: 'success' | 'error';
  error?: string;
}

/** A note for the parse warnings, in record order. */
type ReadNote =
  | { kind: 'duplicate'; line: number; uuid: string }
  | { kind: 'unpaired'; result: UnpairedResult };

/**
 * One read of a Claude session file: what it keeps between records and what
 * it gives.
 *
 * WHY one shape for both reads: the full parse and the append parse must
 * give the same rows for the same records. They now run the same loop
 * (consumeClaudeRecord); they differ only in where the read starts (byte 0
 * and an empty state, or the cursor) and in how its result is packed.
 */
interface ClaudeRead {
  context: ClaudeSessionContext;
  ordinal: number;
  turnIndex: number;
  turnId?: string;
  /** Message uuids seen in this read; an append read starts with the cursor's recent uuids. */
  seenUuids: Set<string>;
  recentUuids: string[];
  titleRank: number;
  /** Title from a title record of this read. */
  title?: string;
  /** The latest recap of this read (claudeRecap). */
  recap?: { text: string; at?: string };
  cwd?: string;
  gitBranch?: string;
  sessionMetadata: ClaudeSessionMetadata | null;
  startedAt?: string;
  endedAt?: string;
  /** Compact records in this read. */
  compacts: number;
  truncatedUuids: Set<string>;
  dagNodes: Map<string, ClaudeDAGNode>;
  /** Tool calls of this read, by tool use id, for result pairing. */
  toolCalls: Map<string, TraceToolCall>;
  messages: TraceMessage[];
  /** Tool calls and thinking blocks, in record order. */
  activities: TraceActivity[];
  notes: ReadNote[];
  errors: ParseError[];
  /**
   * The session fields as the append writer takes them, set record by
   * record (starts as the delta's base patch).
   */
  patch: IncrementalParseDelta['sessionPatch'];
  /** Set when an append cannot continue; the read stops at that record. */
  fallback?: { reason: string; line: number; raw: string };
  offset: number;
  line: number;
  openRecord: boolean;
  recordsRead: number;
}

/** Where a read starts. */
interface ClaudeReadStart {
  ordinal: number;
  turnIndex: number;
  turnId?: string;
  recentUuids: string[];
  titleRank: number;
  offset: number;
  line: number;
  openRecord: boolean;
  patch: IncrementalParseDelta['sessionPatch'];
}

/**
 * A new read at the given start.
 *
 * @param context - The session context from the file path
 * @param start   - Byte offset, counters and turn of the first record to read
 */
function newClaudeRead(context: ClaudeSessionContext, start: ClaudeReadStart): ClaudeRead {
  return {
    context,
    ordinal: start.ordinal,
    turnIndex: start.turnIndex,
    turnId: start.turnId,
    seenUuids: new Set(start.recentUuids),
    recentUuids: [...start.recentUuids],
    titleRank: start.titleRank,
    sessionMetadata: null,
    compacts: 0,
    truncatedUuids: new Set(),
    dagNodes: new Map(),
    toolCalls: new Map(),
    messages: [],
    activities: [],
    notes: [],
    errors: [],
    patch: start.patch,
    offset: start.offset,
    line: start.line,
    openRecord: start.openRecord,
    recordsRead: 0,
  };
}

/**
 * Read the records of a Claude session file from a byte offset to its end.
 *
 * WHAT: splits the file with readJsonlRecords, skips empty lines and
 * api-request-blob lines, and gives each record to consumeClaudeRecord. A
 * record that fails is a parse error; the read goes on. An append fallback
 * stops the read.
 *
 * @param read        - The read to fill
 * @param filePath    - The session file
 * @param startOffset - Byte offset of the first record
 * @param startLine   - Lines before startOffset
 */
async function readClaudeFile(read: ClaudeRead, filePath: string, startOffset: number, startLine: number): Promise<void> {
  for await (const record of readJsonlRecords(filePath, { startOffset, startLine })) {
    read.recordsRead++;
    read.offset = record.endOffset;
    read.line = record.lineNumber;
    read.openRecord = !record.terminated;
    const line = record.line;
    if (!line.trim()) continue;
    if (line.startsWith(API_REQUEST_BLOB_PREFIX)) continue;

    try {
      consumeClaudeRecord(read, JSON.parse(line) as ClaudeJsonlLine, record.lineNumber, line);
    } catch (err) {
      read.errors.push({
        line: record.lineNumber,
        raw: line.substring(0, 200),
        error: err instanceof Error ? err.message : 'Unknown error',
      });
    }
    if (read.fallback) return;
  }
}

/**
 * Attach a result to its tool call of this read, or keep it as unpaired.
 *
 * WHAT: an error result sets status 'error' and keeps the content as the
 * error; any other result sets status 'success'. A result without a tool use
 * id is dropped, except a task notification, which the full parse warns about.
 */
function pairClaudeResult(
  read: ClaudeRead,
  kind: UnpairedResult['kind'],
  toolUseId: string | undefined,
  event: TraceToolResultEvent,
  line: number,
  isError = false
): void {
  const status = isError ? 'error' : 'success';
  const error = isError ? event.content : undefined;
  const toolCall = toolUseId ? read.toolCalls.get(toolUseId) : undefined;
  if (toolCall) {
    toolCall.resultEvents.push(event);
    toolCall.status = status;
    if (error !== undefined) toolCall.error = error;
    return;
  }
  if (!toolUseId && kind !== 'task_notification') return;
  read.notes.push({ kind: 'unpaired', result: { kind, toolUseId, line, event, status, error } });
}

/** The text of a tool_result block's content. */
function claudeToolResultText(content: unknown): string {
  return typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content
          .map((c: any) => (typeof c === 'string' ? c : c.text || JSON.stringify(c)))
          .join('\n')
      : JSON.stringify(content ?? '');
}

/**
 * Apply one Claude record to a read.
 *
 * WHAT, in order: title, cwd and branch; drop a uuid seen before; start and
 * end time; a compact record gives a system message; session metadata and
 * relationship; background-job notifications pair with their tool call; a
 * recap sets the session's recap; a cron or /loop run gives a system message
 * (claudeScheduledRun); an interrupt gives a system message; local commands are skipped; tool results
 * pair with their tool call (a result-only record gives a tool_result
 * message); any other message opens a turn (user) or joins it, and an
 * assistant message gives its tool calls and thinking blocks.
 * WHY the fallback: an append read that resumes inside a turn needs the
 * turn id from the cursor; an older cursor without it asks for a full parse.
 *
 * @param read   - The read
 * @param parsed - The record
 * @param lineNum - Its 1-based line number
 * @param raw    - Its text, for a fallback error
 */
function consumeClaudeRecord(read: ClaudeRead, parsed: ClaudeJsonlLine, lineNum: number, raw: string): void {
  const { context, patch } = read;
  // api-request-blob lines store a copy of an API request payload. They
  // repeat earlier messages and tool_use ids, so they are not conversation
  // records; parsing them inserts duplicate tool calls.
  if (parsed.type === 'api-request-blob') return;

  const title = nextClaudeTitle(parsed, read.titleRank);
  if (title) {
    read.title = title.title;
    read.titleRank = title.rank;
    patch.name = title.title;
    if (title.rank === USER_TITLE_RANK) patch.userNamed = true;
  }

  if (typeof parsed.cwd === 'string' && parsed.cwd.trim()) {
    read.cwd = parsed.cwd;
    patch.cwd = parsed.cwd;
    patch.project = parsed.cwd;
  }
  if (typeof parsed.gitBranch === 'string' && parsed.gitBranch.trim()) {
    read.gitBranch = parsed.gitBranch;
    patch.gitBranch = parsed.gitBranch;
  }

  // UUID deduplication — only applies to real message UUIDs.
  if (typeof parsed.uuid === 'string' && parsed.uuid.length > 0) {
    if (read.seenUuids.has(parsed.uuid)) {
      read.notes.push({ kind: 'duplicate', line: lineNum, uuid: parsed.uuid });
      return;
    }
    read.seenUuids.add(parsed.uuid);
    pushRecentUuid(read.recentUuids, parsed.uuid);

    // Register DAG node for parent/child relationship tracking
    read.dagNodes.set(parsed.uuid, {
      uuid: parsed.uuid,
      parentUuid: parsed.parentUuid,
      sessionId: parsed.session?.id || context.uuid,
      parentSessionId: undefined, // resolved later
      relationshipType: context.relationshipType || 'root',
    });
  }

  if (parsed.timestamp) {
    read.startedAt ??= parsed.timestamp;
    read.endedAt = parsed.timestamp;
    // The writer keeps an existing started_at, as the full parser keeps the first timestamp.
    patch.startedAt ??= parsed.timestamp;
    patch.endedAt = parsed.timestamp;
    patch.status = 'idle';
  }

  // Compact boundary handling
  // Real Claude logs emit isCompactSummary: true (not just type: "compact")
  const isCompact =
    parsed.type === 'compact' ||
    (parsed as any).isCompactSummary === true;
  if (isCompact) {
    // Prefer compact.truncatedUuids; fall back to top-level truncatedUuids array
    const truncatedUuids: string[] =
      (parsed as any).compact?.truncatedUuids ||
      (parsed as any).truncatedUuids ||
      [];
    read.compacts++;
    for (const uuid of truncatedUuids) {
      read.truncatedUuids.add(uuid);
    }
    // No turn: a compact message belongs to no turn.
    read.messages.push({
      id: `${context.uuid}-${read.ordinal}`,
      ordinal: read.ordinal,
      role: 'system',
      content: `Context compacted at line ${lineNum}. Truncated UUIDs: ${truncatedUuids.join(', ')}`,
      timestamp: parsed.timestamp,
      sourceMetadata: {
        sourceType: 'claude-code',
        sourceFile: context.filePath,
        sourceLine: lineNum,
        sourceVersion: context.sourceVersion || 'unknown',
        cwd: read.cwd,
        gitBranch: read.gitBranch,
      },
    });
    read.ordinal++;
    return;
  }

  if (parsed.session) {
    patch.sourceSessionId = parsed.session.id;
    const parsedSessionCwd = parsed.session.cwd || read.cwd;
    patch.cwd = parsedSessionCwd || patch.cwd;
    if (parsedSessionCwd) {
      patch.project = parsedSessionCwd;
    }
    patch.gitBranch = parsed.session.gitBranch || read.gitBranch || patch.gitBranch;
  }

  // Capture session metadata from lines that have session info. The
  // last line with session metadata decides the relationship.
  read.sessionMetadata = nextClaudeSessionMetadata(read.sessionMetadata, parsed, context, read.cwd, read.gitBranch);
  if (read.sessionMetadata) {
    Object.assign(patch, resolveClaudeRelationship(context, read.sessionMetadata));
  }
  if (parsed.session) {
    // Also update DAG node with resolved session info
    const node = read.dagNodes.get(parsed.uuid);
    if (node) {
      node.sessionId = parsed.session.id;
    }
  }

  // The end of a background job, in the queue-operation form.
  const queuedNotification = queuedClaudeTaskNotification(parsed);
  if (queuedNotification) {
    pairClaudeResult(read, 'queued_notification', queuedNotification.toolUseId, {
      type: 'result_event',
      timestamp: parsed.timestamp,
      content: queuedNotification.content,
      isPartial: false,
    }, lineNum);
    return;
  }

  const recap = claudeRecap(parsed);
  if (recap) {
    read.recap = recap;
    patch.recap = recap.text;
    patch.recapAt = recap.at;
    return;
  }

  // A cron or /loop run: a system message in no turn, as a compaction.
  const scheduledRun = claudeScheduledRun(parsed);
  if (scheduledRun) {
    read.messages.push(createClaudeSystemMessage(context, read.ordinal, lineNum, scheduledRun, parsed.timestamp, read.cwd, read.gitBranch));
    read.ordinal++;
    return;
  }

  // Skip lines without a message object (e.g., system-only lines)
  if (!parsed.message) return;

  const role = parsed.message.role;
  const userTextContent = role === 'user' ? getClaudeTextContent(parsed) : '';
  const taskNotification = parseClaudeTaskNotification(userTextContent);
  if (taskNotification) {
    pairClaudeResult(read, 'task_notification', taskNotification.toolUseId, {
      type: 'result_event',
      timestamp: parsed.timestamp,
      content: taskNotification.content,
      isPartial: false,
    }, lineNum);
    return;
  }

  const missingTurn = !read.turnId && read.turnIndex >= 0;
  if (isClaudeRequestInterrupted(userTextContent)) {
    if (missingTurn) {
      read.fallback = { reason: 'missing_turn_context', line: lineNum, raw };
      return;
    }
    read.messages.push(createClaudeSystemMessage(
      context,
      read.ordinal,
      lineNum,
      '[Request interrupted by user]',
      parsed.timestamp,
      read.cwd,
      read.gitBranch,
      read.turnId,
      read.turnIndex >= 0 ? read.turnIndex : undefined
    ));
    read.ordinal++;
    return;
  }

  if (role === 'user' && isClaudeLocalCommandMessage(parsed)) return;

  // User messages: a tool_result-only record does not open a turn. Its
  // results pair with the matching tool calls.
  if (role === 'user' && Array.isArray(parsed.message.content)) {
    const blocks = parsed.message.content as any[];
    const toolResultBlocks = blocks.filter((b) => b.type === 'tool_result');
    const nonToolResultBlocks = blocks.filter((b) => b.type !== 'tool_result');

    for (const tb of toolResultBlocks) {
      pairClaudeResult(read, 'tool_result', tb.tool_use_id, {
        type: 'result_event',
        timestamp: parsed.timestamp,
        content: claudeToolResultText(tb.content),
        isPartial: false,
      }, lineNum, Boolean(tb.is_error));
    }

    if (nonToolResultBlocks.length === 0 && toolResultBlocks.length > 0) {
      if (missingTurn) {
        read.fallback = { reason: 'missing_turn_context', line: lineNum, raw };
        return;
      }
      read.messages.push({
        id: `${context.uuid}-${read.ordinal}`,
        ordinal: read.ordinal,
        role: 'tool_result',
        content: toolResultBlocks
          .map((tb) => typeof tb.content === 'string' ? tb.content : JSON.stringify(tb.content))
          .join('\n'),
        timestamp: parsed.timestamp,
        sourceMetadata: {
          sourceType: 'claude-code',
          sourceFile: context.filePath,
          sourceLine: lineNum,
          sourceVersion: context.sourceVersion || 'unknown',
          cwd: read.cwd,
          gitBranch: read.gitBranch,
        },
        turnId: read.turnId,
        turnIndex: read.turnIndex >= 0 ? read.turnIndex : undefined,
        isRealUserInput: false,
        tokenUsage: normalizeClaudeTokenUsage(parsed.message.usage),
      });
      read.ordinal++;
      return;
    }
    // Fall through to normal message parsing for mixed user messages
  }

  if (role !== 'user' && missingTurn) {
    read.fallback = { reason: 'missing_turn_context', line: lineNum, raw };
    return;
  }

  const message = parseMessage(parsed, read.ordinal, context, lineNum, read.cwd, read.gitBranch);
  if (message.role === 'user') {
    read.turnIndex++;
    read.turnId = parsed.uuid || `turn-${read.turnIndex}`;
    message.isRealUserInput = true;
  } else {
    message.isRealUserInput = false;
  }
  message.turnIndex = read.turnIndex >= 0 ? read.turnIndex : undefined;
  message.turnId = read.turnId;
  read.messages.push(message);

  // Extract tool calls and thinking blocks from assistant messages
  if (role === 'assistant' || parsed.type === 'assistant') {
    const { toolCalls, thinkingBlocks } = extractClaudeActivities(parsed, context, lineNum, read.ordinal);
    for (const toolCall of toolCalls) {
      read.toolCalls.set(toolCall.id, toolCall);
    }
    read.activities.push(...toolCalls, ...thinkingBlocks);
  }

  read.ordinal++;
}

/** The parse warning of a note in the full parse; null for a note it does not report. */
function fullParseWarning(note: ReadNote): string | null {
  if (note.kind === 'duplicate') return `Line ${note.line}: Duplicate UUID ${note.uuid} — skipping`;
  const { result } = note;
  if (result.kind === 'tool_result') return `Line ${result.line}: tool_result for unknown tool_use_id: ${result.toolUseId}`;
  if (result.kind === 'task_notification') {
    return `Line ${result.line}: task notification for unknown tool_use_id: ${result.toolUseId || '(missing)'}`;
  }
  return null;
}

// ============================================================================
// Main Parser Entry Point
// ============================================================================

/**
 * Parse a Claude Code session file and return structured trace data
 *
 * Key Claude-specific features:
 * - UUID-based streaming deduplication
 * - DAG parentUuid resolution
 * - Compact boundary detection with truncation marking
 * - Subagent session metadata mapping
 *
 * @param filePath - Full path to the JSONL session file
 * @param project - Project name for session metadata
 * @returns ParseResult with session, messages, activities, errors, and warnings
 */
export async function parseClaudeSession(
  filePath: string,
  project: string
): Promise<ParseResult> {
  // Extract session context from file path
  const context = extractClaudeSessionContext(filePath, project);

  // Check if file exists
  if (!fs.existsSync(filePath)) {
    return {
      session: createErrorSession(context, 'File does not exist'),
      messages: [],
      activities: [],
      errors: [
        {
          line: 0,
          raw: filePath,
          error: 'File does not exist',
        },
      ],
      warnings: [],
    };
  }

  // One read of the whole file, which also gives the resume offset.
  const read = newClaudeRead(context, {
    ordinal: 0, turnIndex: -1, recentUuids: [], titleRank: 0, offset: 0, line: 0, openRecord: false, patch: {},
  });
  await readClaudeFile(read, filePath, 0, 0);
  const { messages, activities, errors, sessionMetadata } = read;
  const warnings = read.notes.map(fullParseWarning).filter((warning): warning is string => warning !== null);

  // Resolve DAG relationships
  resolveClaudeDAG(read.dagNodes);

  // Determine session relationship from the last session metadata
  const { rootSessionId, parentSessionId, relationshipType } =
    resolveClaudeRelationship(context, sessionMetadata);

  const tokenTotals = createTokenAccumulator();
  for (const message of messages) addTokenUsage(tokenTotals, message.tokenUsage);
  const startedAt = read.startedAt ?? null;
  const endedAt = read.endedAt ?? null;

  // Build session
  const session: TraceSession = {
    id: context.uuid,
    source: 'claude-code',
    project: sessionMetadata?.cwd || read.cwd || context.project,
    // Sync falls back to the first prompt when the file has no title record.
    name: read.title,
    userNamed: read.titleRank === USER_TITLE_RANK,
    recap: read.recap?.text,
    recapAt: read.recap?.at,
    startedAt,
    endedAt,
    status: endedAt ? 'idle' : 'active',
    rootSessionId,
    parentSessionId,
    relationshipType,
    sourceSessionId: sessionMetadata?.sessionId || context.sourceSessionId,
    cwd: sessionMetadata?.cwd || read.cwd,
    gitBranch: sessionMetadata?.gitBranch || read.gitBranch,
    sourceVersion: context.sourceVersion || 'unknown',
    metrics: {
      messageCount: messages.length,
      userMessageCount: messages.filter((m) => m.role === 'user').length,
      inputTokens: tokenTotals.inputTokens,
      outputTokens: tokenTotals.outputTokens,
      cacheReadTokens: tokenTotals.cacheReadTokens,
      cacheWriteTokens: tokenTotals.cacheWriteTokens,
      reasoningTokens: tokenTotals.reasoningTokens,
      totalTokens: tokenTotals.totalTokens,
      hasToolCalls: activities.some((activity) => activity.type === 'tool_call'),
      terminationStatus: undefined,
      parserMalformedLines: errors.length,
      isTruncated: read.truncatedUuids.size > 0 || read.compacts > 0,
    },
    turns: [], // Will be populated by turn assembler
  };

  const cursorState: ClaudeCursorState = {
    offset: read.offset,
    line: read.line,
    openRecord: read.openRecord,
    turnId: read.turnId,
    recentUuids: read.recentUuids,
    titleRank: read.titleRank,
  };

  return {
    session,
    messages,
    activities,
    errors,
    warnings,
    cursorState: { ...cursorState },
  };
}

/**
 * Parse the records added to a Claude session file since `options.state`.
 *
 * Reads from the state's byte offset to the end of the file with the same
 * record loop as the full parser (readClaudeFile). A tool result for a tool
 * call of an earlier read goes to `toolResultEvents`; the writer attaches
 * it, or ignores it when that tool call is unknown, as the full parser does.
 *
 * @returns The delta; null when no new record is complete yet
 */
export async function parseClaudeSessionAppend(
  filePath: string,
  project: string,
  options: IncrementalParseOptions
): Promise<IncrementalParseDelta | null> {
  const context = extractClaudeSessionContext(filePath, project);
  const baseDelta = () => createClaudeIncrementalDelta(context, options);
  const fullReparse = (reason: string, error: string): IncrementalParseDelta => {
    const delta = baseDelta();
    delta.requiresFullReparse = true;
    delta.fallbackReason = reason;
    delta.errors.push({ line: 0, raw: filePath, error });
    return delta;
  };

  const state = readClaudeCursorState(options.state);
  if (!state) return fullReparse('invalid_cursor_state', 'The cursor state is not a Claude cursor state');
  let fileSize: number;
  try {
    fileSize = fs.statSync(filePath).size;
  } catch {
    return fullReparse('file_missing', 'File does not exist');
  }
  if (fileSize < state.offset) return fullReparse('truncated', 'The file is shorter than the cursor offset');

  // The last read ended with a record that had no '\n' (a valid JSON last
  // line). A '\n' now written after it only closes that record: skip it, so
  // it is not counted as an empty line.
  let startOffset = state.offset;
  if (state.openRecord && fileSize > state.offset) {
    const fd = fs.openSync(filePath, 'r');
    try {
      const next = Buffer.alloc(1);
      fs.readSync(fd, next, 0, 1, state.offset);
      if (next[0] === 10) startOffset += 1;
    } finally {
      fs.closeSync(fd);
    }
  }

  const delta = baseDelta();
  const read = newClaudeRead(context, {
    ordinal: options.startOrdinal,
    turnIndex: options.startTurnIndex,
    turnId: state.turnId,
    recentUuids: state.recentUuids,
    titleRank: state.titleRank ?? 0,
    offset: startOffset,
    line: state.line,
    openRecord: state.openRecord === true && startOffset === state.offset,
    patch: delta.sessionPatch,
  });
  await readClaudeFile(read, filePath, startOffset, state.line);

  delta.messages = read.messages;
  delta.toolCalls = read.activities.filter((activity): activity is TraceToolCall => activity.type === 'tool_call');
  for (const note of read.notes) {
    if (note.kind === 'duplicate') {
      delta.warnings.push(`Line ${note.line}: duplicate UUID ${note.uuid} skipped`);
    } else if (note.result.toolUseId) {
      // A tool call of an earlier read: the writer attaches the result.
      const { toolUseId, event, status, error } = note.result;
      delta.toolResultEvents.push({ toolId: toolUseId, event, status, error });
    }
  }
  delta.errors.push(...read.errors);
  for (const message of read.messages) addUsageToDelta(delta, message.tokenUsage);
  if (read.compacts > 0) delta.metricsDelta.isTruncated = true;

  if (read.fallback) {
    delta.requiresFullReparse = true;
    delta.fallbackReason = read.fallback.reason;
    delta.errors.push({ line: read.fallback.line, raw: read.fallback.raw.substring(0, 200), error: read.fallback.reason });
    return delta;
  }

  // Nothing new is complete. Only the closing '\n' of an open record still
  // moves the cursor, or the next sync would read it again.
  if (read.recordsRead === 0 && startOffset === state.offset) return null;

  finalizeClaudeDelta(
    delta,
    {
      offset: read.offset,
      line: read.line,
      openRecord: read.openRecord,
      turnId: read.turnId,
      recentUuids: read.recentUuids,
      titleRank: read.titleRank,
    },
    read.ordinal,
    read.turnIndex
  );
  return delta;
}

/** Session metadata that Claude lines carry; the last line that has it wins. */
interface ClaudeSessionMetadata {
  sessionId?: string;
  sessionType?: string;
  parentId?: string;
  cwd?: string;
  gitBranch?: string;
}

/**
 * Update the session metadata from one parsed line.
 *
 * WHY shared: the full and the append parser must read the same metadata, or
 * a live session shows another relationship than after a reindex.
 */
function nextClaudeSessionMetadata(
  current: ClaudeSessionMetadata | null,
  parsed: ClaudeJsonlLine,
  context: ClaudeSessionContext,
  sessionCwd: string | undefined,
  sessionGitBranch: string | undefined
): ClaudeSessionMetadata | null {
  let metadata = current;
  if (parsed.session) {
    metadata = {
      sessionId: parsed.session.id,
      sessionType: parsed.session.type,
      parentId: parsed.session.parentId,
      cwd: parsed.session.cwd || sessionCwd,
      gitBranch: parsed.session.gitBranch || sessionGitBranch,
    };
  }
  if (typeof parsed.sessionId === 'string' && parsed.sessionId.trim()) {
    metadata = {
      ...(metadata || {}),
      sessionId: parsed.sessionId,
      sessionType: context.relationshipType,
      parentId: context.parentSessionId,
      cwd: sessionCwd,
      gitBranch: sessionGitBranch,
    };
  }
  if (typeof parsed.agentId === 'string' && parsed.agentId.trim()) {
    metadata = {
      ...(metadata || {}),
      sessionId: parsed.agentId,
      sessionType: 'subagent',
      parentId: context.parentSessionId,
      cwd: sessionCwd,
      gitBranch: sessionGitBranch,
    };
  }
  return metadata;
}

/**
 * Session relationship from the path context and the last session metadata.
 *
 * @returns root, parent and relationship type, as the full parser stores them
 */
export function resolveClaudeRelationship(
  context: Pick<ClaudeSessionContext, 'rootSessionId' | 'parentSessionId' | 'relationshipType'>,
  metadata: ClaudeSessionMetadata | null
): {
  rootSessionId: string | undefined;
  parentSessionId: string | undefined;
  relationshipType: 'root' | 'subagent' | 'fork' | 'continuation';
} {
  let rootSessionId = context.rootSessionId;
  let parentSessionId = context.parentSessionId;
  let relationshipType = context.relationshipType || 'root';
  if (!metadata?.sessionType) return { rootSessionId, parentSessionId, relationshipType };

  switch (metadata.sessionType) {
    case 'subagent':
      relationshipType = 'subagent';
      parentSessionId = metadata.parentId || parentSessionId;
      rootSessionId = rootSessionId || parentSessionId;
      break;
    case 'fork':
    case 'continuation':
      // A fork or continuation keeps the root of the path context.
      relationshipType = metadata.sessionType;
      parentSessionId = metadata.parentId || parentSessionId;
      break;
    default:
      relationshipType = 'root';
  }

  return { rootSessionId, parentSessionId, relationshipType };
}

function createClaudeIncrementalDelta(
  context: ClaudeSessionContext,
  options: IncrementalParseOptions
): IncrementalParseDelta {
  return {
    sessionId: options.sessionId || context.uuid,
    sourceType: 'claude-code',
    messages: [],
    toolCalls: [],
    toolResultEvents: [],
    subagentLinks: [],
    sessionPatch: {
      id: options.sessionId || context.uuid,
      source: 'claude-code',
      sourceSessionId: context.sourceSessionId,
      sourceVersion: context.sourceVersion || 'unknown',
    },
    metricsDelta: {
      messageCount: 0,
      userMessageCount: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheReadTokens: 0,
      totalCacheWriteTokens: 0,
      totalReasoningTokens: 0,
      totalTokens: 0,
      hasToolCalls: false,
      parserMalformedLines: 0,
    },
    cursorUpdate: {
      state: options.state,
      lastMessageOrdinal: options.startOrdinal - 1,
      lastTurnIndex: options.startTurnIndex,
    },
    errors: [],
    warnings: [],
  };
}

function finalizeClaudeDelta(
  delta: IncrementalParseDelta,
  state: ClaudeCursorState,
  nextOrdinal: number,
  currentTurnIndex: number
): void {
  delta.metricsDelta.messageCount = delta.messages.length;
  delta.metricsDelta.userMessageCount = delta.messages.filter((message) => message.role === 'user').length;
  delta.metricsDelta.hasToolCalls = delta.toolCalls.length > 0;
  delta.metricsDelta.parserMalformedLines = delta.errors.length;
  delta.cursorUpdate = {
    state: { ...state },
    lastMessageOrdinal: nextOrdinal - 1,
    lastTurnIndex: currentTurnIndex,
  };
}

/**
 * Extract session context from file path
 *
 * Claude JSONL filenames follow pattern {uuid}.jsonl in ~/.claude/sessions/.
 * Extracts UUID from filename using regex.
 *
 * @param filePath - Full path to session file
 * @param project - Project name
 * @returns SessionContext with extracted metadata
 */
function extractClaudeSessionContext(
  filePath: string,
  project: string
): ClaudeSessionContext {
  const basename = path.basename(filePath, '.jsonl');
  const parentDir = path.basename(path.dirname(filePath));
  const grandparentDir = path.basename(path.dirname(path.dirname(filePath)));
  const parentUuid = parentDir === 'subagents' ? grandparentDir : undefined;

  let uuid = basename;
  let parentSessionId: string | undefined;
  let rootSessionId: string | undefined;
  let relationshipType: ClaudeSessionContext['relationshipType'] = 'root';
  let sourceSessionId: string | undefined = basename;

  if (basename.startsWith('agent-') && parentUuid) {
    const agentId = basename.replace(/^agent-/, '');
    uuid = `claude-agent:${parentUuid}:${agentId}`;
    parentSessionId = parentUuid;
    rootSessionId = parentUuid;
    relationshipType = 'subagent';
    sourceSessionId = agentId;
  }

  let fileMtime: number;
  try {
    fileMtime = fs.statSync(filePath).mtimeMs;
  } catch {
    fileMtime = 0;
  }

  return {
    sessionKey: uuid,
    uuid,
    project,
    filePath,
    fileMtime,
    rootSessionId,
    parentSessionId,
    relationshipType,
    sourceSessionId,
    sourceVersion: 'unknown', // resolved during parse from first line
  };
}

/**
 * Create an error session for failure cases
 */
function createErrorSession(
  context: SessionContext,
  errorMsg: string
): TraceSession {
  return {
    id: context.uuid,
    source: 'claude-code',
    project: context.project,
    startedAt: null,
    endedAt: null,
    status: 'error',
    rootSessionId: undefined,
    parentSessionId: undefined,
    relationshipType: undefined,
    metrics: {
      messageCount: 0,
      userMessageCount: 0,
      totalTokens: 0,
      hasToolCalls: false,
      parserMalformedLines: 0,
      isTruncated: false,
    },
    turns: [],
  };
}

function isClaudeLocalCommandMessage(parsed: ClaudeJsonlLine): boolean {
  if (parsed.isMeta === true) return true;

  const content = parsed.message?.content;
  if (typeof content !== 'string') return false;

  const normalized = content.trim().toLowerCase();
  if (normalized.startsWith('<command-message')) return false;
  return (
    normalized.startsWith('<local-command-caveat') ||
    normalized.startsWith('<local-command-stdout') ||
    normalized.startsWith('<command-name>')
  );
}

function getClaudeTextContent(parsed: ClaudeJsonlLine): string {
  const content = parsed.message?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';

  return content
    .filter((block: any) => block?.type === 'text' && typeof block.text === 'string')
    .map((block: any) => block.text)
    .join('\n');
}

function isClaudeRequestInterrupted(content: string): boolean {
  return content.trim() === '[Request interrupted by user]';
}

function parseClaudeTaskNotification(content: string): {
  taskId?: string;
  toolUseId?: string;
  content: string;
} | null {
  const trimmed = content.trim();
  if (!trimmed.toLowerCase().startsWith('<task-notification>')) return null;

  return {
    taskId: extractXmlTag(trimmed, 'task-id'),
    toolUseId: extractXmlTag(trimmed, 'tool-use-id'),
    content: trimmed,
  };
}

/**
 * The task notification of a queue-operation record, or null.
 *
 * WHY: newer Claude Code writes the end of a background job (a Bash or Agent
 * call run in the background, a Monitor) as a queue-operation "enqueue"
 * record, not as a user message. Without it a finished job looks like it
 * still runs. Only "enqueue": the "remove" record repeats the same text.
 *
 * @param parsed - One JSONL record
 */
export function queuedClaudeTaskNotification(parsed: ClaudeJsonlLine): ReturnType<typeof parseClaudeTaskNotification> {
  if (parsed.type !== 'queue-operation' || parsed.operation !== 'enqueue' || typeof parsed.content !== 'string') return null;
  return parseClaudeTaskNotification(parsed.content);
}

function extractClaudeCommandUserContent(content: unknown): string {
  if (typeof content !== 'string') return '';

  const commandName = extractXmlTag(content, 'command-name');
  const commandArgs = extractXmlTag(content, 'command-args');
  if (!commandName) return '';

  return [commandName, commandArgs].filter(Boolean).join(' ').trim();
}

function extractXmlTag(content: string, tagName: string): string | undefined {
  const match = content.match(new RegExp(`<${tagName}>([\\s\\S]*?)<\\/${tagName}>`, 'i'));
  return match?.[1]?.trim() || undefined;
}

function createClaudeSystemMessage(
  context: SessionContext,
  ordinal: number,
  lineNum: number,
  content: string,
  timestamp?: string,
  cwd?: string,
  gitBranch?: string,
  turnId?: string,
  turnIndex?: number
): TraceMessage {
  return {
    id: `${context.uuid}-${ordinal}`,
    ordinal,
    role: 'system',
    content,
    timestamp,
    turnId,
    turnIndex,
    isRealUserInput: false,
    sourceMetadata: {
      sourceType: 'claude-code',
      sourceFile: context.filePath,
      sourceLine: lineNum,
      sourceVersion: (context as any).sourceVersion || 'unknown',
      cwd,
      gitBranch,
    },
  };
}

// ============================================================================
// Message Parsing
// ============================================================================

/**
 * Parse a single Claude Code message from a parsed JSONL line
 *
 * @param parsed - Parsed ClaudeJsonlLine
 * @param ordinal - Message ordinal position
 * @param context - Session context
 * @param lineNum - Line number for source metadata
 * @returns TraceMessage in canonical format
 */
function parseMessage(
  parsed: ClaudeJsonlLine,
  ordinal: number,
  context: SessionContext,
  lineNum: number,
  cwd?: string,
  gitBranch?: string
): TraceMessage {
  const msg = parsed.message!;

  // Extract content from message
  let content = '';
  const commandUserContent = msg.role === 'user'
    ? extractClaudeCommandUserContent(msg.content)
    : '';
  if (commandUserContent) {
    content = commandUserContent;
  } else if (typeof msg.content === 'string') {
    content = msg.content;
  } else if (Array.isArray(msg.content)) {
    // Concatenate text blocks; tool_use blocks handled separately
    const textBlocks = msg.content
      .filter((b: any) => b.type === 'text')
      .map((b: any) => b.text || '');
    content = textBlocks.join('\n');
  }

  const sourceMetadata: SourceMetadata = {
    sourceType: 'claude-code',
    sourceFile: context.filePath,
    sourceLine: lineNum,
    sourceVersion: (context as any).sourceVersion || 'unknown',
    cwd,
    gitBranch,
  };

  // Map Claude role to canonical MessageRole
  const roleMap: Record<string, MessageRole> = {
    user: 'user',
    assistant: 'assistant',
    system: 'system',
    tool_result: 'tool_result',
  };
  const role: MessageRole = roleMap[msg.role] || 'system';

  return {
    id: `${context.uuid}-${ordinal}`,
    ordinal,
    role,
    content,
    timestamp: parsed.timestamp,
    model: msg.model,
    tokenUsage: normalizeClaudeTokenUsage(msg.usage),
    sourceMetadata,
  };
}

// ============================================================================
// Activity Extraction (tool calls + thinking blocks)
// ============================================================================

/**
 * Extract tool calls and thinking blocks from Claude Code assistant message content blocks
 *
 * Scans raw.message.content array for:
 * - type='tool_use': emits TraceToolCall with messageOrdinal for sync
 * - type='thinking': emits TraceThinkingBlock for replay-accessible data
 *
 * Uses block.id as the tool_use_id for result pairing in assembler.
 * Tool input stored as JSON.stringify — never evaluated.
 *
 * @param raw - Parsed ClaudeJsonlLine
 * @param context - Session context
 * @param lineNum - Line number for ID generation and sourceLine metadata
 * @param messageOrdinal - Ordinal of the owning message for sync persistence
 * @returns Object with toolCalls and thinkingBlocks arrays
 */
function extractClaudeActivities(
  raw: ClaudeJsonlLine,
  context: SessionContext,
  lineNum: number,
  messageOrdinal: number
): { toolCalls: TraceToolCall[]; thinkingBlocks: TraceThinkingBlock[] } {
  const toolCalls: TraceToolCall[] = [];
  const thinkingBlocks: TraceThinkingBlock[] = [];

  const msg = raw.message;
  if (!msg || !Array.isArray(msg.content)) return { toolCalls, thinkingBlocks };

  for (const block of msg.content) {
    if (block.type === 'tool_use') {
      const name = block.name || 'unknown';
      const category = inferClaudeToolCategory(name);

      toolCalls.push({
        type: 'tool_call',
        id: block.id || `${context.uuid}-${lineNum}-${toolCalls.length}`,
        name,
        category,
        inputJson: JSON.stringify(block.input || {}),
        resultEvents: [],
        status: 'pending',
        messageOrdinal,
        sourceLine: lineNum,
      });
    } else if (block.type === 'thinking') {
      // Retain thinking blocks for replay — not silently dropped
      thinkingBlocks.push({
        type: 'thinking',
        content: typeof block.thinking === 'string' ? block.thinking : '',
        isRedacted: block.thinking == null || block.thinking === '',
      });
    }
  }

  return { toolCalls, thinkingBlocks };
}

// ============================================================================
// DAG Resolution
// ============================================================================

/**
 * Resolve DAG relationships from tracked nodes
 *
 * For each node with a parentUuid, looks up the parent node and determines
 * the relationship type based on session metadata.
 *
 * parentUuid maps DAG relationships (fork/continuation/subagent).
 * Orphaned parentUuid references logged as warnings; no cross-file traversal.
 *
 * @param nodes - Map of UUID to ClaudeDAGNode
 * @returns Map of resolved session relationships
 */
function resolveClaudeDAG(
  nodes: Map<string, ClaudeDAGNode>
): Map<string, { parentSessionId: string; relationshipType: string }> {
  const resolved = new Map<string, { parentSessionId: string; relationshipType: string }>();

  nodes.forEach((node, uuid) => {
    if (!node.parentUuid) {
      // Root node — no parent to resolve
      return;
    }

    const parentNode = nodes.get(node.parentUuid);
    if (!parentNode) {
      // Orphaned parentUuid — logged as warning later if needed
      return;
    }

    // Parent and child share root if same session or parent is root
    const parentSessionId = parentNode.sessionId;
    let relationshipType = 'fork';

    if (node.relationshipType === 'subagent') {
      relationshipType = 'subagent';
    } else if (node.relationshipType === 'continuation') {
      relationshipType = 'continuation';
    }

    resolved.set(uuid, { parentSessionId, relationshipType });
  });

  return resolved;
}
