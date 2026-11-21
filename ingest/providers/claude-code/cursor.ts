/**
 * Claude Code Cursor State
 *
 * WHAT: where the next append read of a Claude session file starts, as sync
 * stores it (opaque to sync) in ingest_file_cursors.provider_state.
 *
 * @module ingest/providers/claude-code/cursor
 */

import type { ProviderCursorState } from '../../parser/types';

/**
 * Where the next append read of a Claude session file starts.
 * Stored by sync as the file's provider cursor state.
 */
export interface ClaudeCursorState {
  /** Byte offset after the last record read. */
  offset: number;
  /** Lines read so far (line numbers of the next records follow it). */
  line: number;
  /** True when the last record had no '\n' yet (see readJsonlRecords). */
  openRecord?: boolean;
  /** Turn id of the current turn: the uuid of the last real user message. */
  turnId?: string;
  /**
   * The last RECENT_UUID_LIMIT message uuids. The full parser drops a line
   * whose uuid it saw before (streaming rewrites of one message); the append
   * parser checks against these, so adjacent rewrites drop in both.
   */
  recentUuids: string[];
  /**
   * Priority of the title record that named the session (see
   * nextClaudeTitle); 0 when none did. The append parser needs it so a lower
   * record in a later read does not replace a /rename.
   */
  titleRank?: number;
}

/** How many recent uuids the cursor keeps for the duplicate check. */
export const RECENT_UUID_LIMIT = 32;

/**
 * Read a stored cursor state; undefined when it is not a valid Claude state.
 *
 * @param state - The opaque state that sync stored
 */
export function readClaudeCursorState(state: ProviderCursorState | null | undefined): ClaudeCursorState | undefined {
  if (!state) return undefined;
  const { offset, line, openRecord, turnId, recentUuids, titleRank } = state as Partial<ClaudeCursorState>;
  if (!Number.isInteger(offset) || (offset as number) < 0) return undefined;
  if (!Number.isInteger(line) || (line as number) < 0) return undefined;
  return {
    offset: offset as number,
    line: line as number,
    openRecord: openRecord === true,
    turnId: typeof turnId === 'string' && turnId ? turnId : undefined,
    recentUuids: Array.isArray(recentUuids) ? recentUuids.filter((u): u is string => typeof u === 'string') : [],
    titleRank: Number.isInteger(titleRank) ? titleRank : 0,
  };
}

/** Add a uuid to the recent list, keeping the last RECENT_UUID_LIMIT. */
export function pushRecentUuid(recentUuids: string[], uuid: string): void {
  recentUuids.push(uuid);
  if (recentUuids.length > RECENT_UUID_LIMIT) recentUuids.splice(0, recentUuids.length - RECENT_UUID_LIMIT);
}
