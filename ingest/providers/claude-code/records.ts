/**
 * Claude Code Record Types
 *
 * WHAT: the raw shapes of Claude Code JSONL lines, and the DAG and compact
 * records the parser builds from them.
 *
 * WHY here: they are Claude Code formats. The generic parser contract
 * (ingest/parser/types.ts) holds no provider shape.
 *
 * @module ingest/providers/claude-code/records
 */

/**
 * Raw Claude Code JSONL line structure
 *
 * Claude Code session files are JSONL format where each line is a JSON object
 * with a 'uuid' field for streaming dedup (UUID for streaming dedup).
 *
 * parentUuid maps DAG relationships (fork/continuation/subagent).
 */
export interface ClaudeJsonlLine {
  uuid: string; // Unique message UUID (used for streaming dedup)
  parentUuid?: string; // Parent message UUID for DAG structure
  type: string; // 'assistant', 'user', 'system', 'compact', etc.
  message?: {
    role: string;
    content:
      | string
      | Array<{
          type: string;
          text?: string;
          name?: string;
          input?: unknown;
          id?: string;
          // thinking block fields (Claude extended thinking)
          thinking?: string;
          // tool_result block fields
          tool_use_id?: string;
          content?: string | unknown[];
          is_error?: boolean;
        }>;
    model?: string;
    usage?: {
      input_tokens?: number;
      output_tokens?: number;
      cache_creation_input_tokens?: number;
      cache_read_input_tokens?: number;
    };
  };
  session?: {
    id: string;
    type?: string; // 'root', 'subagent', 'fork', 'continuation'
    parentId?: string;
    cwd?: string;
    gitBranch?: string;
  };
  timestamp?: string;
  // Compact summary lines (real logs set isCompactSummary, not only type: "compact").
  isCompactSummary?: boolean;
  compact?: { truncatedUuids?: string[] };
  truncatedUuids?: string[];
  [key: string]: unknown;
}

/**
 * Claude DAG relationship record
 *
 * Used during parsing to track parent/child session relationships.
 * Maps DAG structure (root, subagent, fork, continuation).
 */
export interface ClaudeDAGNode {
  uuid: string;
  parentUuid?: string;
  sessionId: string;
  parentSessionId?: string;
  relationshipType: 'root' | 'subagent' | 'fork' | 'continuation';
}
