/**
 * Parser-Internal Types
 *
 * These types separate parser implementation details from the canonical trace contract.
 * Parsers build ParseResult then extract canonical TraceSession/TraceMessage for storage.
 *
 * @module ingest/parser/types
 */

import {
  TraceSession,
  TraceMessage,
  TraceToolCall,
  TraceToolResultEvent,
  TraceSubagentLink,
  TraceActivity,
  TokenUsage,
  TraceSource,
} from '@/types/trace';

// ============================================================================
// Parser Output Types
// ============================================================================

/**
 * Result of parsing a session file
 *
 * Wraps canonical trace types with parser metadata like errors and warnings
 */
export interface ParseResult {
  session: TraceSession;
  messages: TraceMessage[];
  activities: TraceActivity[];
  tokenEvents?: TokenUsageEvent[];
  errors: ParseError[];
  warnings: string[];
  /**
   * Where the next append read starts, in the provider's own terms. Sync
   * stores it with the file cursor and hands it back unread. Absent when the
   * provider cannot append: the next change then gives a full parse.
   */
  cursorState?: ProviderCursorState;
}

/**
 * Provider state saved with a file cursor, as JSON.
 *
 * WHY opaque: only the provider knows how its files grow (byte offsets for
 * JSONL, something else for other formats). Sync must not depend on it.
 */
export type ProviderCursorState = Record<string, unknown>;

export type TokenUsageAttribution = 'event' | 'message' | 'session';

export interface TokenUsageEvent {
  timestamp?: string;
  usage: TokenUsage;
  attribution: TokenUsageAttribution;
}

/**
 * Parse error for tracking malformed lines
 *
 * Individual line errors don't fail the entire parse - they're tracked
 * for debugging and reported in session metrics
 */
export interface ParseError {
  line: number;
  raw: string;
  error: string;
}

/**
 * A result for a tool call that an earlier append already wrote.
 * `status` and `error` update that tool call, as a full parse would.
 */
export interface IncrementalToolResultEvent {
  toolId: string;
  event: TraceToolResultEvent;
  status?: 'success' | 'error';
  /** Set when the result is an error; the tool call keeps it as `error`. */
  error?: string;
}

export interface IncrementalParseOptions {
  /** State from the last full or append parse of this file. */
  state: ProviderCursorState;
  /** Ordinal for the first new message. */
  startOrdinal: number;
  /** Turn index of the last stored message; -1 when none. */
  startTurnIndex: number;
  sessionId?: string;
  parserVersion: string;
}

export interface IncrementalParseDelta {
  sessionId: string;
  sourceType: TraceSource;
  messages: TraceMessage[];
  toolCalls: TraceToolCall[];
  toolResultEvents: IncrementalToolResultEvent[];
  subagentLinks: TraceSubagentLink[];
  tokenEvents?: TokenUsageEvent[];
  sessionPatch: Partial<TraceSession>;
  metricsDelta: {
    messageCount: number;
    userMessageCount: number;
    totalInputTokens: number;
    totalOutputTokens: number;
    totalCacheReadTokens?: number;
    totalCacheWriteTokens?: number;
    totalReasoningTokens?: number;
    totalTokens?: number;
    hasToolCalls: boolean;
    parserMalformedLines: number;
    /** True when the delta has a compact boundary: the session becomes truncated. */
    isTruncated?: boolean;
  };
  cursorUpdate: {
    /** State to resume the next append from. */
    state: ProviderCursorState;
    lastMessageOrdinal: number;
    lastTurnIndex: number;
  };
  errors: ParseError[];
  warnings: string[];
  requiresFullReparse?: boolean;
  fallbackReason?: string;
}

// ============================================================================
// Session Extraction Context
// ============================================================================

/**
 * Session metadata extracted from file path and content
 *
 * Captures information about where the session came from and how to
 * uniquely identify it
 */
export interface SessionContext {
  sessionKey: string; // The session UUID
  uuid: string; // Session UUID
  project: string; // Extracted from path or config
  filePath: string; // Full path to JSONL file
  fileMtime: number; // File modification time
}
