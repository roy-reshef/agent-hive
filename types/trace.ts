/**
 * Canonical Trace Contract
 *
 * This module defines the canonical trace data model for AgentHive.
 * It supports a multi-source architecture (currently Claude Code only).
 *
 * The trace model is used by:
 * - Ingest service for parsing and indexing
 * - Parsers for source-specific log conversion
 * - Frontend for session replay and visualization
 */

// ============================================================================
// Source Types
// ============================================================================

/**
 * Provider IDs the app supports.
 *
 * WHY a const array: the TraceSource type derives from it, and runtime code
 * (API validation, sync and watcher loops) iterates it. To add a provider,
 * add its id here; the compiler then asks for the matching entries in
 * SOURCE_LABELS, ingest/providers PROVIDERS and AGENT_TOOL_DEFINITIONS.
 */
export const TRACE_SOURCES = ['claude-code'] as const;

/** One provider id, such as 'claude-code'. Stored in the DB `source` column. */
export type TraceSource = (typeof TRACE_SOURCES)[number];

/**
 * Canonical display labels for trace sources.
 * All user-facing source names should read from this single map.
 */
export const SOURCE_LABELS: Record<TraceSource, string> = {
  'claude-code': 'Claude',
};

export function isTraceSource(value: string): value is TraceSource {
  return Object.prototype.hasOwnProperty.call(SOURCE_LABELS, value);
}

export function getSourceLabel(source: TraceSource | string): string {
  return isTraceSource(source) ? SOURCE_LABELS[source] : source;
}

// ============================================================================
// Session Types
// ============================================================================

/**
 * Session status
 */
export type SessionStatus =
  | 'active'
  | 'idle'
  | 'aborted'
  | 'error'
  | 'unknown';

/**
 * Session-level metrics
 */
export interface SessionMetrics {
  messageCount: number;
  userMessageCount: number;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  hasToolCalls: boolean;
  terminationStatus?: string;
  parserMalformedLines: number;
  isTruncated: boolean;
}

/**
 * Estimated cost of each token type, in USD.
 * WHY: the cost tooltip shows which token type makes the cost (in a long
 * session that is mostly cache reads). Output includes thinking tokens.
 */
export interface CostParts {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface ActivityCounts {
  toolCalls: number;
  skills: number;
  subagents: number;
  thinking: number;
  system: number;
}

/**
 * Canonical session model
 *
 * A session represents a single agent conversation from start to end.
 * It may contain subagent relationships (forks, spawned agents).
 */
export interface TraceSession {
  id: string;
  source: TraceSource;
  project: string;
  /** Profile (named sessions root) the session file is in, such as `personal`. */
  profile?: string;
  name?: string;
  /** True when the user gave the name (/rename): the session is a mission (Missions page). */
  userNamed?: boolean;
  /** Claude's latest recap of the session ("You want X. Your next step: Y."), and its time. */
  recap?: string;
  recapAt?: string;
  startedAt: string | null;
  endedAt: string | null;
  updatedAt?: string;
  lastSyncAt?: string;
  status: SessionStatus;
  rootSessionId?: string; // For forks/subagents
  parentSessionId?: string; // For subagent relationships
  relationshipType?: 'root' | 'subagent' | 'fork' | 'continuation';
  sourceSessionId?: string;
  cwd?: string;
  gitBranch?: string;
  sourceVersion?: string;
  model?: string;
  summary?: string;
  metrics: SessionMetrics;
  turns: TraceTurn[];
  activityCounts?: ActivityCounts;

  // Enrichment fields (computed at query time)
  displayTitle?: string;
  durationMs?: number | null;
  totalTurns?: number;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCost?: number | null;
  /** Split of `estimatedCost` by token type; absent when no model has a price. */
  estimatedCostParts?: CostParts;
  costPricingStatus?: string | null;
}

// ============================================================================
// Turn Types
// ============================================================================

/**
 * Turn: user input + assistant response + activities
 *
 * A turn represents one complete user-agent exchange cycle.
 */
export interface TraceTurn {
  id: string;
  sessionId: string;
  index: number;
  userMessage: TraceMessage | null;
  assistantMessages: TraceMessage[];
  activities: TraceActivity[];
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number | null;
  tokenUsage?: TokenUsage;
  /** True if turn was truncated by a compact boundary */
  isTruncated?: boolean;
  /** Per-turn computed metadata */
  enrichment?: TurnEnrichment;
}

/**
 * Per-turn enrichment computed at query time.
 * Contains activity counts, failure status, and warning flags
 * for the compact turn header and inspector.
 */
export interface TurnEnrichment {
  activityCounts: ActivityCounts;
  failureStatus: 'success' | 'error' | 'partial';
  truncated: boolean;
  warningStatus: boolean;
}

// ============================================================================
// Message Types
// ============================================================================

/**
 * Message role
 */
export type MessageRole = 'user' | 'assistant' | 'system' | 'tool_result';

/**
 * Message within a turn
 */
export interface TraceMessage {
  id: string;
  ordinal: number;
  role: MessageRole;
  content: string;
  timestamp?: string;
  model?: string;
  tokenUsage?: TokenUsage;
  turnId?: string;
  turnIndex?: number;
  isRealUserInput?: boolean;
  sourceMetadata: SourceMetadata;
}

// ============================================================================
// Activity Union Type
// ============================================================================

/**
 * Activity: tool call, skill use, subagent link, thinking, or system event
 *
 * Discriminated union: use `type` field to determine which specific interface.
 */
export type TraceActivity =
  | TraceToolCall
  | TraceSkillUse
  | TraceSubagentLink
  | TraceThinkingBlock
  | TraceSystemEvent;

// ============================================================================
// Tool Call Types
// ============================================================================

/**
 * Tool category for UI grouping/filtering
 */
export type ToolCategory =
  | 'Bash'
  | 'Edit'
  | 'Read'
  | 'Grep'
  | 'Task'
  | 'Agent'
  | 'Other';

/**
 * Tool call activity
 */
export interface TraceToolCall {
  type: 'tool_call';
  id: string;
  name: string;
  category: ToolCategory;
  inputJson: string;
  resultEvents: TraceToolResultEvent[];
  status: 'pending' | 'success' | 'error';
  error?: string;
  durationMs?: number;
  /** Ordinal of the message that owns this tool call — used by sync to write tool_calls.message_ordinal */
  messageOrdinal?: number;
  /** Source line number for diagnostics */
  sourceLine?: number;
  /** Human-readable tool label for UI display */
  displayName?: string;
}

/**
 * Tool result event (streaming output chunks)
 */
export interface TraceToolResultEvent {
  type: 'result_event';
  timestamp?: string;
  content: string;
  isPartial: boolean;
}

// ============================================================================
// Skill Use Types
// ============================================================================

/**
 * Skill use activity
 */
export interface TraceSkillUse {
  type: 'skill_use';
  name: string;
  inputSummary: string;
  result?: string;
  status: 'success' | 'error';
  /** Human-readable skill label for UI display */
  displayName?: string;
  /** Duration of skill execution in milliseconds */
  durationMs?: number;
  /** Error message if skill execution failed */
  error?: string;
}

// ============================================================================
// Subagent Link Types
// ============================================================================

/**
 * Subagent relationship (spawned or attached agent session)
 */
export interface TraceSubagentLink {
  type: 'subagent_link';
  subagentSessionId: string;
  subagentSource: TraceSource;
  relationship: 'spawned' | 'attached';
  /** Ordinal of the message that spawned or attached the subagent, when known. */
  messageOrdinal?: number;
  /** Duration of subagent session in milliseconds */
  durationMs?: number;
}

// ============================================================================
// Thinking Block Types
// ============================================================================

/**
 * Thinking/reasoning block (Claude Code extended thinking)
 */
export interface TraceThinkingBlock {
  type: 'thinking';
  content: string;
  isRedacted: boolean;
}

// ============================================================================
// System Event Types
// ============================================================================

/**
 * System event (errors, warnings, status changes)
 */
export interface TraceSystemEvent {
  type: 'system';
  subtype: string;
  content: string;
}

// ============================================================================
// Token Usage Types
// ============================================================================

/**
 * Token usage normalized across sources
 */
export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  usageSemantics?: 'additive' | 'overlap';
}

// ============================================================================
// Source Metadata Types
// ============================================================================

/**
 * Source provenance metadata for debugging
 */
export interface SourceMetadata {
  sourceType: TraceSource;
  sourceFile: string;
  sourceLine?: number;
  sourceVersion?: string;
  cwd?: string;
  gitBranch?: string;
}
