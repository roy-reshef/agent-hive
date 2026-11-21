/**
 * Sync Types
 *
 * WHAT: the shapes shared by the sync orchestration, the cursor logic and the
 * session writer: results, progress events, file snapshots and cursors.
 *
 * WHY a separate module: the three sync modules use them, and none of them
 * should import another one only for its types.
 *
 * @module ingest/sync/types
 */

import type { ProviderCursorState } from '../parser/types';
import type { TraceSource } from '@/types/trace';

export interface SyncResult {
  sessionsInserted: number;
  sessionsUpdated: number;
  messagesInserted: number;
  toolCallsInserted: number;
  toolResultEventsInserted: number;
  errors: string[];
  metrics?: SyncMetrics;
}

export interface SyncMetrics {
  filesConsidered: number;
  filesSkippedBeforeParse: number;
  filesParsed: number;
  filesParsedFully?: number;
  filesParsedIncrementally?: number;
  incrementalFallbacks?: number;
  largestFileBytes: number;
}

export interface SyncProgressEvent {
  sourceType: SyncSourceType;
  filePath: string;
  fileSize: number;
  currentOffset: number;
  filesConsidered: number;
  filesSkippedBeforeParse: number;
  filesParsed: number;
  largestFileBytes: number;
}

export interface SyncObserver {
  onFileStart?: (event: SyncProgressEvent) => void;
  onFileProgress?: (event: SyncProgressEvent) => void;
  onFileComplete?: (event: SyncProgressEvent) => void;
}

export type SyncSourceType = TraceSource;

export interface FileSnapshotWithIdentity {
  size: number;
  mtimeIso: string;
  inode: number;
  device: number;
}

export type FileSnapshot = FileSnapshotWithIdentity;

export interface IngestFileCursor {
  sourceType: SyncSourceType;
  filePath: string;
  sessionId: string | null;
  fileSize: number;
  fileMtime: string | null;
  fileInode: number | null;
  fileDevice: number | null;
  parserVersion: string;
  /** The provider's resume state (opaque); null when it gave none. */
  providerState: ProviderCursorState | null;
  lastMessageOrdinal: number;
  lastTurnIndex: number;
  lastSuccessAt: string | null;
  lastFallbackReason: string | null;
}

export type CursorFallbackReason =
  | 'no_cursor'
  | 'force'
  | 'snapshot_unavailable'
  | 'truncated'
  | 'file_identity_changed'
  | 'parser_version_changed'
  | 'invalid_cursor'
  | 'no_provider_state'
  | 'missing_cursor_session'
  | 'missing_cursor_session_row'
  | 'derived_rows_missing';

export type CursorDecision =
  | {
      type: 'skip_unchanged';
      cursor?: IngestFileCursor;
      snapshot: FileSnapshotWithIdentity;
    }
  | {
      type: 'incremental_append';
      cursor: IngestFileCursor;
      snapshot: FileSnapshotWithIdentity;
      /** The provider state to resume from. */
      state: ProviderCursorState;
      startOrdinal: number;
      startTurnIndex: number;
    }
  | {
      type: 'full_reparse';
      reason: CursorFallbackReason;
      cursor?: IngestFileCursor;
      snapshot?: FileSnapshotWithIdentity;
    };

export interface UpsertCursorInput {
  sourceType: SyncSourceType;
  filePath: string;
  sessionId: string;
  /** The file as sync saw it before the read. */
  snapshot: FileSnapshotWithIdentity;
  providerState: ProviderCursorState | null;
  lastMessageOrdinal: number;
  lastTurnIndex: number;
  fallbackReason: string | null;
}

/**
 * Options for writeSessionToDatabase
 */
export interface WriteSessionOptions {
  /**
   * Force reparse — bypass the file_hash skip cache and always re-write derived rows.
   * Used when a parser fix has been applied and existing indexed sessions must be rebuilt.
   */
  force?: boolean;
  /**
   * Precomputed parser cache key to persist in sessions.file_hash.
   * SQLite-backed sources use per-session fingerprints rather than file bytes.
   */
  cacheFileHash?: string;
  /**
   * Real filesystem path used only for file_size/file_mtime when sourceFile is
   * a logical path such as "/path/local.db#session_id".
   */
  sourceFileStatsPath?: string;
  /** Size and mtime that sync read before the parse; used instead of a new stat. */
  fileSnapshot?: Pick<FileSnapshotWithIdentity, 'size' | 'mtimeIso'>;
  /**
   * File cursor to store in the same transaction as the rows. WHY: a crash
   * between the two writes would leave rows and cursor out of step.
   */
  cursor?: UpsertCursorInput;
}

/**
 * Options for syncSource
 */
export interface SyncSourceOptions {
  /** Force reparse — bypasses file_hash skip cache; reparses all session files */
  force?: boolean;
  /** Maximum number of session files to parse for this sync call */
  limit?: number;
  /** Sort candidate files by newest mtime before applying limit */
  sortByMtimeDesc?: boolean;
  /** Internal progress reporter used by the scheduler/debug endpoint. */
  observer?: SyncObserver;
  /**
   * Called by a full scan after each file. The scheduler uses it to sync
   * waiting live-file changes first, so they do not wait for the whole scan.
   */
  betweenFiles?: () => Promise<void>;
}
