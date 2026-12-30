/**
 * Ingest Service Main Entry Point
 *
 * Starts HTTP API server with the health endpoint and the API routes,
 * initializes SQLite database, manages graceful shutdown.
 */

import * as path from 'path';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
import { getConfig, loadConfig, DEBOUNCE_MS, RESYNC_INTERVAL_MS, STARTUP_SYNC_LIMIT, SYNC_HISTORY_LIMIT } from './config/index.js';
import { openDatabase, initSchema, closeDatabase, getDatabase } from './db/index.js';
import { deleteSessionsOutsideRetention, reclaimFreeSpace, retentionCutoffIso } from './db/retention.js';
import { sessionsRoutes } from './api/sessions.js';
import { profilesRoutes } from './api/profiles.js';
import { planUsageRoutes } from './api/plan-usage.js';
import { liveAgentsRoutes, readLiveAgents, signalsOfSession } from './api/live-agents.js';
import { missionsRoutes } from './api/missions.js';
import { turnsRoutes } from './api/turns.js';
import { overviewRoutes } from './api/overview.js';
import { metricsRoutes } from './api/metrics.js';
import { notesRoutes } from './api/notes.js';
import { seenRoutes } from './api/seen.js';
import { createRemindersRoutes } from './api/reminders.js';
import { fireDueReminders } from './db/reminders.js';
import { startReminderScheduler, type ReminderScheduler } from './reminders/scheduler.js';
import { showDesktopNotification } from './reminders/desktop-notify.js';
import { insertPhases, readLastPhases } from './db/metrics-log.js';
import { GONE_KEPT_MS, startPhaseRecorder, type PhaseRecorder } from './metrics/phase-recorder.js';
import { createPinsRoutes, defaultPinsDeps } from './api/pins.js';
import { createCleanupSettingsRoutes, defaultCleanupDeps } from './api/cleanup-settings.js';
import { createAutomationSettingsRoutes, defaultAutomationSettingsDeps } from './api/automation-settings.js';
import { createFactoryRoutes, defaultFactoryDeps } from './api/factory.js';
import { pinnedSessionIds } from './db/pins.js';
import { pinCopiesDir, syncPinCopies } from './sync/pin-copies.js';
import { profileOfPath } from './api/profiles.js';
import { indexRetentionDays } from './config/claude-cleanup.js';
import { eventsRoutes } from './api/routes/events.js';
import { createTerminalRoutes, defaultTerminalDeps } from './api/terminal.js';
import { paneStateKey, watchPanes } from './terminal/pane-watch.js';
import { capturePaneScreen, listSessionPanes } from './terminal/tmux.js';
import { tmuxSocketFromEnv } from './terminal/control.js';
import packageJson from '../package.json';
import { createWatcher } from './src/watcher.js';
import { createSyncScheduler } from './src/sync-scheduler.js';
import { sseManager } from './src/sse.js';
import { logger } from './logger.js';
import { PROVIDERS } from './providers/index.js';
import type { ServiceContext, HealthStatus, StartupSyncState } from './types.js';
import { TRACE_SOURCES } from '../types/trace.js';
import { syncPaths, syncSource, type SyncSourceType } from './sync/index.js';

// ============================================================================
// Module State
// ============================================================================

export const app = new Hono();
let context: ServiceContext | null = null;
let retentionTimer: ReturnType<typeof setInterval> | null = null;
let stopPaneWatch: (() => void) | null = null;
let phaseRecorder: PhaseRecorder | null = null;
let reminderScheduler: ReminderScheduler | null = null;

const RETENTION_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** The profile of a session file, '' when no profile root holds it. */
const profileOf = (filePath: string) => profileOfPath(filePath) ?? '';

/**
 * Delete the session groups with no activity in the retention period, except
 * the sessions of pinned missions. The period is the longest cleanupPeriodDays
 * of the profiles, at least INGEST_RETENTION_DAYS (config/claude-cleanup.ts).
 *
 * WHY an SSE event: the frontend refetches its lists on session_removed, so a
 * daily run does not leave deleted sessions on screen.
 *
 * @param retentionDays - Days of activity to keep
 * @param reason        - For the log line
 */
function applyRetention(retentionDays: number, reason: 'startup' | 'daily'): void {
  try {
    const days = indexRetentionDays(retentionDays, [...getConfig().profiles.values()].flat());
    const cutoff = retentionCutoffIso(days);
    const db = getDatabase();
    const deleted = deleteSessionsOutsideRetention(db, cutoff, pinnedSessionIds(db, profileOf));
    if (deleted > 0) {
      logger.info(`[retention] ${reason}: deleted ${deleted} sessions with no activity since ${cutoff}`);
      sseManager.emit('session_removed', { count: deleted });
    }
  } catch (err) {
    logger.error(`[retention] ${reason} run failed:`, err);
  }
}

/**
 * Keep the transcript copies of the pinned missions (see sync/pin-copies.ts).
 * WHY at startup before the first sync: a transcript that Claude Code deleted
 * comes back first, so a rebuild of the index finds it.
 *
 * @param dbPath - The DB file; the copies are next to it
 * @param reason - For the log line
 */
function applyPinCopies(dbPath: string, reason: 'startup' | 'daily'): void {
  try {
    const { copied, restored } = syncPinCopies(getDatabase(), pinCopiesDir(dbPath), profileOf);
    if (copied + restored > 0) logger.info(`[pins] ${reason}: copied ${copied}, put back ${restored} pinned transcripts`);
  } catch (err) {
    logger.error(`[pins] ${reason} run failed:`, err);
  }
}

/**
 * Get the active service context (lazy accessor for routes)
 */
export function getServiceContext(): ServiceContext | null {
  return context;
}

// ============================================================================
// API Routes
// ============================================================================

/**
 * GET /health - Health check endpoint
 */
app.get('/health', (c) => {
  const health: HealthStatus = {
    status: context ? 'ok' : 'error',
    ready: Boolean(context?.syncState.startupComplete),
    version: packageJson.version,
    uptime: process.uptime(),
    database: context?.db ? 'connected' : 'disconnected',
    sync: context?.syncState
      ? { ...context.syncState, scheduler: context.syncScheduler?.getStatus() ?? null }
      : null,
  };

  return c.json(health);
});

app.route('/', sessionsRoutes);
app.route('/', profilesRoutes);
app.route('/', planUsageRoutes);
app.route('/', liveAgentsRoutes);
app.route('/', missionsRoutes);
app.route('/', turnsRoutes);
app.route('/', overviewRoutes);
app.route('/', metricsRoutes);
app.route('/', notesRoutes);
app.route('/', seenRoutes);
// A change tells the open tabs, and fires a reminder whose new time has passed.
app.route('/', createRemindersRoutes({
  onChange: () => {
    sseManager.emit('reminders_changed', {});
    reminderScheduler?.check();
  },
}));
app.route('/', createPinsRoutes(defaultPinsDeps()));
app.route('/', createCleanupSettingsRoutes(defaultCleanupDeps()));
app.route('/', createAutomationSettingsRoutes(defaultAutomationSettingsDeps()));
app.route('/', createFactoryRoutes(defaultFactoryDeps()));

// Mount SSE event routes (global + per-session streams)
app.route('/', eventsRoutes);

// Mount terminal control routes (off without a control token)
app.route('/', createTerminalRoutes(defaultTerminalDeps()));

// ============================================================================
// Error Handling
// ============================================================================

/**
 * Global error handler: answers a generic error, so no internals (message,
 * stack) leave ingest. The log keeps the details.
 */
app.onError((err, c) => {
  logger.error('[api] Unhandled error:', err);
  return c.json({
    error: 'Internal server error',
  }, 500);
});

// ============================================================================
// Service Lifecycle
// ============================================================================

/**
 * Start ingest service
 */
export async function start(): Promise<void> {
  try {
    // Load configuration
    const config = loadConfig();

    // Open database
    logger.info(`Opening database: ${config.dbPath}`);
    const db = openDatabase({ path: config.dbPath });

    // Initialize schema
    logger.info('Initializing database schema...');
    initSchema();

    // Retention, then VACUUM when enough is free. Both run before the server
    // listens: VACUUM blocks the DB while it rewrites the file.
    applyRetention(config.retentionDays, 'startup');
    applyPinCopies(config.dbPath, 'startup');
    const reclaim = reclaimFreeSpace(db);
    if (reclaim.vacuumed) {
      const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);
      logger.info(`[retention] VACUUM: ${mb(reclaim.bytesBefore)} MB -> ${mb(reclaim.bytesAfter)} MB`);
    }
    retentionTimer = setInterval(() => {
      applyRetention(config.retentionDays, 'daily');
      applyPinCopies(config.dbPath, 'daily');
    }, RETENTION_INTERVAL_MS);
    retentionTimer.unref?.();

    // Reminders fire at their time: in the open tabs, or as a desktop
    // notification when no tab listens (reminders/scheduler.ts).
    reminderScheduler = startReminderScheduler({
      fireDue: (nowIso) => fireDueReminders(getDatabase(), nowIso),
      emitChanged: () => sseManager.emit('reminders_changed', {}),
      openTabs: () => sseManager.getStats().subscribers,
      notifyDesktop: (reminder) => showDesktopNotification(reminder),
    });

    const syncState: StartupSyncState = {
      phase: 'starting',
      startupComplete: false,
      foregroundLimit: STARTUP_SYNC_LIMIT,
      currentSource: null,
      lastSyncAt: null,
      lastError: null,
    };

    // Start HTTP server before filesystem discovery and initial indexing. Health
    // reports ready=false until the bounded warmup sync completes, but TCP is
    // available immediately so Next.js startup does not wait for old sessions.
    const server = serve({
      fetch: app.fetch,
      port: config.port,
      hostname: config.host,
    });

    const syncScheduler = createSyncScheduler(
      { syncSource, syncPaths },
      { historyLimit: SYNC_HISTORY_LIMIT }
    );

    // Store context before background initialization so routes/health can answer.
    context = { config, db, server, sseManager, watcher: null, syncScheduler, syncState };

    // The pages learn at once when a claude pane starts, ends, changes session, or shows or closes a dialog.
    const socket = tmuxSocketFromEnv();
    const dialogOf = async (sessionId: string, paneId: string) => {
      const screen = await capturePaneScreen(socket, paneId);
      return screen ? signalsOfSession(getDatabase(), sessionId).readDialog(screen)?.signature ?? null : null;
    };
    stopPaneWatch = watchPanes(() => paneStateKey(() => listSessionPanes(socket), dialogOf), () => {
      sseManager.emit('panes_changed', {});
      phaseRecorder?.poke();
    });

    logger.info(`Ingest service listening on port ${config.port}`);
    logger.debug(`Health check: http://${config.host}:${config.port}/health`);

    void initializeSourcesAndSync();
  } catch (err) {
    logger.error('Failed to start ingest service:', err);
    throw err;
  }
}

async function initializeSourcesAndSync(): Promise<void> {
  const active = context;
  if (!active) return;

  try {
    active.syncState.phase = 'discovering';

    // The watcher watches each configured root recursively, so it also sees
    // folders made after startup. Sync discovers the session folders itself.
    const sourceDirs = new Map<SyncSourceType, string[]>(
      TRACE_SOURCES.map((sourceType) => [sourceType, active.config.toolDirs.get(sourceType) ?? []])
    );

    // Create watcher before warmup so routes can report it, but start it only
    // after foreground warmup. This prevents startup warmup and file events
    // from overlapping before the scheduler is ready to coalesce work.
    const watcher = createWatcher({
      sourceDirs,
      debounceMs: DEBOUNCE_MS,
      resyncIntervalMs: RESYNC_INTERVAL_MS,
      isSessionFile: (sourceType, filePath) => PROVIDERS[sourceType].isSessionFile(path.basename(filePath)),
      onPathsChanged: async (sourceType, paths) => {
        try {
          await active.syncScheduler?.enqueuePaths(sourceType, paths, 'watcher');
        } catch (err) {
          logger.error(`[watcher] Path sync failed for ${sourceType}:`, err);
        }
      },
      onFullResync: async (sourceType) => {
        try {
          await active.syncScheduler?.enqueueFullSource(sourceType, 'periodic');
        } catch (err) {
          logger.error(`[watcher] Periodic sync failed for ${sourceType}:`, err);
        }
      },
    });
    if (context) {
      context.watcher = watcher;
    }

    // Bounded startup warmup: parse a small latest-first slice before reporting
    // ready=true. Full historical indexing continues in the background below.
    const sourceTypes: SyncSourceType[] = [...TRACE_SOURCES];

    active.syncState.phase = 'warming';
    logger.info(`Running startup warmup sync: latest ${STARTUP_SYNC_LIMIT} files per source...`);

    for (const sourceType of sourceTypes) {
      active.syncState.currentSource = sourceType;
      try {
        const result = await active.syncScheduler!.enqueueFullSource(sourceType, 'startup-warmup', {
          limit: STARTUP_SYNC_LIMIT,
          sortByMtimeDesc: true,
        });
        active.syncState.lastSyncAt = new Date().toISOString();
        logger.debug(`Warmup sync ${sourceType}: +${result.sessionsInserted} new, ~${result.sessionsUpdated} updated`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        active.syncState.lastError = message;
        logger.error(`Warmup sync failed for ${sourceType}:`, err);
      }
    }

    active.syncState.startupComplete = true;
    active.syncState.currentSource = null;

    // WHY after the warmup: the live sessions are indexed then, so the first
    // read does not log them as gone.
    phaseRecorder = startPhaseRecorder({
      readAgents: async () => {
        const nowMs = Date.now();
        const live = await readLiveAgents(getDatabase(), nowMs, tmuxSocketFromEnv());
        if (live === 'unknown') throw new Error('No profile filter, so no unknown profile');
        return { agents: live.agents, nowIso: new Date(nowMs).toISOString() };
      },
      readLast: () => readLastPhases(getDatabase(), new Date(Date.now() - GONE_KEPT_MS).toISOString()),
      write: (rows) => insertPhases(getDatabase(), rows),
    });

    logger.info('Starting file watcher...');
    await watcher.start();

    active.syncState.phase = 'indexing';
    logger.info('Running background full sync for all sources...');
    for (const sourceType of sourceTypes) {
      active.syncState.currentSource = sourceType;
      try {
        const result = await active.syncScheduler!.enqueueFullSource(sourceType, 'background');
        active.syncState.lastSyncAt = new Date().toISOString();
        logger.debug(`Background sync ${sourceType}: +${result.sessionsInserted} new, ~${result.sessionsUpdated} updated`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        active.syncState.lastError = message;
        logger.error(`Background sync failed for ${sourceType}:`, err);
      }
    }

    active.syncState.phase = 'idle';
    active.syncState.currentSource = null;
  } catch (err) {
    const activeContext = context;
    if (activeContext) {
      activeContext.syncState.phase = 'error';
      activeContext.syncState.startupComplete = true;
      activeContext.syncState.currentSource = null;
      activeContext.syncState.lastError = err instanceof Error ? err.message : String(err);
    }
    logger.error('Failed to initialize sources and sync:', err);
  }
}

/**
 * Stop ingest service
 */
export async function stop(): Promise<void> {
  try {
    if (retentionTimer) {
      clearInterval(retentionTimer);
      retentionTimer = null;
    }

    stopPaneWatch?.();
    stopPaneWatch = null;

    reminderScheduler?.stop();
    reminderScheduler = null;

    await phaseRecorder?.stop(new Date().toISOString());
    phaseRecorder = null;

    if (context?.watcher) {
      logger.info('Stopping file watcher...');
      await context.watcher.stop();
    }

    if (context?.server) {
      logger.info('Stopping HTTP server...');
      context.server.close();
      context.server = null;
    }

    closeDatabase();
    context = null;

    logger.info('Ingest service stopped');
  } catch (err) {
    logger.error('Error during shutdown:', err);
    throw err;
  }
}

// ============================================================================
// CLI Entry Point
// ============================================================================

if (require.main === module) {
  start().catch((err) => {
    logger.error('Failed to start ingest service:', err);
    process.exit(1);
  });

  // Graceful shutdown handlers
  process.on('SIGINT', async () => {
    logger.info('Received SIGINT, shutting down gracefully...');
    try {
      await stop();
      process.exit(0);
    } catch (err) {
      logger.error('Error during shutdown:', err);
      process.exit(1);
    }
  });

  process.on('SIGTERM', async () => {
    logger.info('Received SIGTERM, shutting down gracefully...');
    try {
      await stop();
      process.exit(0);
    } catch (err) {
      logger.error('Error during shutdown:', err);
      process.exit(1);
    }
  });
}
