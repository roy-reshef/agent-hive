/**
 * File Watcher Service
 *
 * Uses chokidar to watch each configured root recursively, so session folders
 * made after startup (a new project, a new subagents/ folder) are seen.
 * Provides debounce (500ms default) with a max wait (2 s default), periodic
 * resync fallback (15 min default), temp file filtering, and graceful error
 * handling. The provider decides which files are session files.
 *
 * @module ingest/src/watcher
 */

import * as chokidar from 'chokidar';
import * as fs from 'fs/promises';
import * as path from 'path';
import { logger } from '../logger';
import type { SyncSourceType } from '../sync/index.js';

// ============================================================================
// Types
// ============================================================================

export interface WatcherConfig {
  /** Map of source type to its root directories. Each root is watched recursively. */
  sourceDirs: Map<SyncSourceType, string[]>;
  /** Debounce window in milliseconds (default 500) */
  debounceMs: number;
  /**
   * Longest time in milliseconds that a change waits while events keep
   * arriving (default 2000). WHY: each event restarts the debounce timer, so
   * without a cap, sessions that write often would delay every sync.
   */
  maxWaitMs?: number;
  /** Periodic resync interval in milliseconds (default 900000 = 15 min) */
  resyncIntervalMs: number;
  /** True when a file is a session file of the source. The provider decides. */
  isSessionFile: (sourceType: SyncSourceType, filePath: string) => boolean;
  /** Callback invoked when files change and debounce fires */
  onPathsChanged: (sourceType: SyncSourceType, paths: string[]) => void | Promise<void>;
  /** Callback invoked by periodic full-source resync fallback */
  onFullResync: (sourceType: SyncSourceType) => void | Promise<void>;
}

export interface WatcherStatus {
  /** Whether the watcher is actively watching */
  running: boolean;
  /** Number of files currently being watched across all sources */
  filesWatched: number;
  /** ISO timestamp of the last sync operation */
  lastSyncAt: string | null;
  /** Last error message, if any */
  lastError: string | null;
  /** Number of source types being watched */
  sourceCount: number;
}

export interface WatcherInstance {
  start(): Promise<void>;
  stop(): Promise<void>;
  getStatus(): WatcherStatus;
}

// ============================================================================
// Temp file suffixes to ignore
// ============================================================================

const TEMP_FILE_SUFFIXES = ['~', '.swp', '.swo', '.tmp', '.temp', '.bak'];
const TEMP_FILE_NAMES = new Set(['.DS_Store', 'Thumbs.db', '.gitkeep']);

function isTempFile(filePath: string): boolean {
  const basename = filePath.split('/').pop() || filePath;
  if (TEMP_FILE_NAMES.has(basename)) return true;
  for (const suffix of TEMP_FILE_SUFFIXES) {
    if (basename.endsWith(suffix)) return true;
  }
  return false;
}

const DEFAULT_MAX_WAIT_MS = 2000;

// ============================================================================
// Factory
// ============================================================================

/**
 * Create a file watcher that monitors source directories for session file changes.
 *
 * Uses chokidar to watch each root recursively for add/change/unlink events on
 * session files, with temp file filtering and debounce. Falls back to periodic
 * directory-consistency resync at the configured interval.
 *
 * @param config - Watcher configuration
 * @returns WatcherInstance with start/stop/getStatus lifecycle
 */
export function createWatcher(config: WatcherConfig): WatcherInstance {
  // ==========================================================================
  // Internal State
  // ==========================================================================

  let pendingPaths = new Map<SyncSourceType, Set<string>>();
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  /** When the oldest change of the current batch arrived (null when no batch). */
  let batchStartedAt: number | null = null;
  const maxWaitMs = config.maxWaitMs ?? DEFAULT_MAX_WAIT_MS;
  let resyncInterval: ReturnType<typeof setInterval> | null = null;
  const chokidarWatchers = new Map<string, chokidar.FSWatcher>();
  const status: WatcherStatus = {
    running: false,
    filesWatched: 0,
    lastSyncAt: null,
    lastError: null,
    sourceCount: 0,
  };

  // ==========================================================================
  // Debounce Logic
  // ==========================================================================

  /**
   * Restart the debounce timer, but never past `maxWaitMs` after the oldest
   * pending change.
   */
  function resetDebounceTimer(): void {
    if (debounceTimer) clearTimeout(debounceTimer);
    const now = Date.now();
    batchStartedAt ??= now;
    const untilMaxWait = batchStartedAt + maxWaitMs - now;
    debounceTimer = setTimeout(() => void flushPendingPaths(), Math.max(0, Math.min(config.debounceMs, untilMaxWait)));
  }

  /**
   * Sync the pending batch.
   *
   * WHY take and reset: the sync is awaited, and changes keep arriving during
   * it. They must go to the next batch. Clearing the shared map after the
   * await would drop them until the next change or resync.
   */
  async function flushPendingPaths(): Promise<void> {
    debounceTimer = null;
    batchStartedAt = null;
    const batch = pendingPaths;
    pendingPaths = new Map();

    for (const [sourceType, paths] of batch.entries()) {
      if (paths.size === 0) continue;
      try {
        await config.onPathsChanged(sourceType, Array.from(paths).sort());
        status.lastSyncAt = new Date().toISOString();
      } catch (err) {
        status.lastError = err instanceof Error ? err.message : String(err);
        logger.error(`[watcher] Sync error for ${sourceType}:`, err);
      }
    }
  }

  // ==========================================================================
  // Path Registration
  // ==========================================================================

  function registerPath(sourceType: SyncSourceType, filePath: string): void {
    if (isTempFile(filePath)) return;
    if (!config.isSessionFile(sourceType, filePath)) return;

    // Add to pending set
    if (!pendingPaths.has(sourceType)) {
      pendingPaths.set(sourceType, new Set());
    }
    pendingPaths.get(sourceType)!.add(filePath);

    // Reset debounce timer
    resetDebounceTimer();
  }

  // ==========================================================================
  // Periodic Resync
  // ==========================================================================

  function runPeriodicResync(): void {
    for (const sourceType of config.sourceDirs.keys()) {
      try {
        const result = config.onFullResync(sourceType);
        if (result instanceof Promise) {
          result.catch((err) => {
            status.lastError = err instanceof Error ? err.message : String(err);
            logger.error(`[watcher] Periodic resync error for ${sourceType}:`, err);
          });
        }
      } catch (err) {
        status.lastError = err instanceof Error ? err.message : String(err);
        logger.error(`[watcher] Periodic resync error for ${sourceType}:`, err);
      }
    }
    status.lastSyncAt = new Date().toISOString();
  }

  // ==========================================================================
  // Lifecycle: start()
  // ==========================================================================

  async function start(): Promise<void> {
    if (status.running) {
      logger.debug('[watcher] Already running, skipping start');
      return;
    }

    status.sourceCount = config.sourceDirs.size;
    const watchErrors: string[] = [];

    for (const [sourceType, dirs] of config.sourceDirs.entries()) {
      for (const dir of dirs) {
        try {
          // Check directory exists
          await fs.access(dir);

          // Recursive (no depth limit): new project and subagents folders are
          // watched as soon as they appear. Other files are ignored so
          // chokidar does not track them.
          const watcher = chokidar.watch(dir, {
            ignoreInitial: true,
            ignored: (filePath, stats) => Boolean(stats?.isFile() && !config.isSessionFile(sourceType, filePath)),
            awaitWriteFinish: {
              stabilityThreshold: 300,
              pollInterval: 100,
            },
          });

          watcher.on('add', (filePath: string) => registerPath(sourceType, filePath));
          watcher.on('change', (filePath: string) => registerPath(sourceType, filePath));
          watcher.on('unlink', (filePath: string) => registerPath(sourceType, filePath));

          watcher.on('error', (err) => {
            const msg = err instanceof Error ? err.message : String(err);
            status.lastError = `Chokidar error on ${dir}: ${msg}`;
            logger.error(`[watcher] Chokidar error: ${dir}:`, msg);
          });

          watcher.on('ready', () => {
            // getWatched(): directory -> the names in it (files and folders).
            // Count only the session files. WHY not _watched: chokidar keeps no
            // such field, so that count was always 0.
            const filesWatched = Object.entries(watcher.getWatched()).reduce(
              (n, [parent, names]) =>
                n + names.filter((name) => config.isSessionFile(sourceType, path.join(parent, name))).length,
              0
            );
            status.filesWatched += filesWatched;
            logger.debug(`[watcher] Ready on ${dir} — watching ${filesWatched} files`);
          });

          chokidarWatchers.set(`${sourceType}:${dir}`, watcher);
          logger.debug(`[watcher] Watching ${sourceType}: ${dir}`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          watchErrors.push(`${sourceType}:${dir}: ${msg}`);
          logger.warn(`[watcher] Cannot watch ${dir}: ${msg}`);
        }
      }
    }

    if (watchErrors.length > 0) {
      status.lastError = watchErrors.join('; ');
      logger.warn(`[watcher] ${watchErrors.length} directories could not be watched`);
    }

    // Start periodic resync
    resyncInterval = setInterval(runPeriodicResync, config.resyncIntervalMs);

    status.running = true;
    logger.info('[watcher] Watcher started');
  }

  // ==========================================================================
  // Lifecycle: stop()
  // ==========================================================================

  async function stop(): Promise<void> {
    if (!status.running) {
      return;
    }

    // Clear debounce timer
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    batchStartedAt = null;

    // Clear resync interval
    if (resyncInterval) {
      clearInterval(resyncInterval);
      resyncInterval = null;
    }

    // Close all chokidar watchers
    const closePromises: Promise<void>[] = [];
    for (const watcher of chokidarWatchers.values()) {
      closePromises.push(watcher.close());
    }
    await Promise.allSettled(closePromises);
    chokidarWatchers.clear();

    // Reset state
    pendingPaths.clear();
    status.running = false;
    status.filesWatched = 0;
    status.sourceCount = 0;

    logger.info('[watcher] Watcher stopped');
  }

  // ==========================================================================
  // Status
  // ==========================================================================

  function getStatus(): WatcherStatus {
    return { ...status };
  }

  return { start, stop, getStatus };
}
