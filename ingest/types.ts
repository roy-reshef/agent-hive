/**
 * Internal Ingest Service Types
 *
 * These types are for ingest service implementation details,
 * separate from the canonical trace contract in types/trace.ts.
 */

import type Database from 'better-sqlite3';
import type { ServerType } from '@hono/node-server';
import type { IngestConfig } from './config/index.js';
import type { TraceSource } from '../types/trace.js';
import type { SSEManager } from './src/sse.js';
import type { WatcherInstance } from './src/watcher.js';
import type { SyncScheduler, SyncSchedulerStatus } from './src/sync-scheduler.js';
import type { IngestHealthResponse } from '../types/api.js';

// ============================================================================
// Service Context
// ============================================================================

export interface ServiceContext {
  config: IngestConfig;
  db: Database.Database;
  server: ServerType | null; // null after shutdown closes it
  sseManager: SSEManager;
  watcher: WatcherInstance | null;
  syncScheduler: SyncScheduler | null;
  syncState: StartupSyncState;
}

// ============================================================================
// Health Status Types
// ============================================================================

export interface StartupSyncState {
  phase: 'starting' | 'discovering' | 'warming' | 'indexing' | 'idle' | 'error';
  startupComplete: boolean;
  foregroundLimit: number;
  currentSource: TraceSource | null;
  lastSyncAt: string | null;
  lastError: string | null;
}

/** GET /health. WHY extends: the UI reads it as IngestHealthResponse (types/api.ts). */
export interface HealthStatus extends IngestHealthResponse {
  status: 'ok' | 'error';
  ready: boolean;
  version: string;
  uptime: number;
  database: 'connected' | 'disconnected';
  sync: (StartupSyncState & { scheduler?: SyncSchedulerStatus | null }) | null;
}

