/**
 * Ingest Service Configuration Management
 *
 * Loads and caches configuration from environment variables.
 * Provides validation and default values.
 */

import { resolveProfiles, type Profile } from './tool-dirs';
import { logger } from '../logger';
import type { SourceToolId } from '@/lib/agent-tools/types';

// ============================================================================
// Types
// ============================================================================

export interface IngestConfig {
  port: number;
  /** The address ingest listens on (INGEST_HOST, default 127.0.0.1). */
  host: string;
  dbPath: string;
  logLevel: 'silent' | 'debug' | 'info' | 'warn' | 'error';
  /** Days of session activity the DB keeps (INGEST_RETENTION_DAYS, default 30). */
  retentionDays: number;
  /** Named sessions roots per provider (see resolveProfiles). */
  profiles: Map<SourceToolId, Profile[]>;
  /** The profile roots per provider, for discovery and sync. */
  toolDirs: Map<SourceToolId, string[]>;
}

// ============================================================================
// Fixed sync values
// ============================================================================

/** Interval of the full resync, which catches what the file watcher missed. */
export const RESYNC_INTERVAL_MS = 15 * 60_000;

/** Quiet time after a file change before the watcher syncs the changed files. */
export const DEBOUNCE_MS = 500;

/** Newest session files per source that sync before ingest reports ready. */
export const STARTUP_SYNC_LIMIT = 50;

/** Sync runs the scheduler keeps in its status. */
export const SYNC_HISTORY_LIMIT = 20;

// ============================================================================
// Module State
// ============================================================================

let cachedConfig: IngestConfig | null = null;

// ============================================================================
// Configuration Loading
// ============================================================================

/**
 * Load configuration from environment variables
 * @throws Error if configuration is invalid
 */
export function loadConfig(): IngestConfig {
  // Parse port
  const portStr = process.env.INGEST_PORT || '8078';
  const port = parseInt(portStr, 10);

  if (isNaN(port)) {
    throw new Error(`Invalid INGEST_PORT: "${portStr}" is not a number`);
  }

  if (port < 1024 || port > 65535) {
    throw new Error(
      `Invalid INGEST_PORT: ${port} must be between 1024 and 65535`
    );
  }

  // WHY 127.0.0.1 by default: the API holds session data, and it must not be
  // on the network.
  const host = process.env.INGEST_HOST?.trim() || '127.0.0.1';

  // Parse database path
  const dbPath = process.env.INGEST_DB_PATH || './data/ingest.db';

  if (!dbPath || dbPath.trim() === '') {
    throw new Error('INGEST_DB_PATH cannot be empty');
  }

  // Validate no obviously malicious paths
  if (dbPath.includes('..')) {
    throw new Error('INGEST_DB_PATH cannot contain ".." (path traversal)');
  }

  // Parse log level
  const rawLogLevel =
    process.env.AGENTHIVE_LOG_LEVEL ||
    (process.env.NODE_ENV === 'production' ? 'warn' : 'info');
  const logLevelStr = rawLogLevel.toLowerCase();
  const validLogLevels = ['silent', 'debug', 'info', 'warn', 'error'];

  if (!validLogLevels.includes(logLevelStr)) {
    throw new Error(
      `Invalid log level: "${rawLogLevel}" must be one of ${validLogLevels.join(', ')}`
    );
  }

  const logLevel = logLevelStr as IngestConfig['logLevel'];

  // WHY 30: Claude Code deletes transcripts after 30 days by default, so the
  // DB keeps the same span and does not grow without bound.
  const retentionDaysStr = process.env.INGEST_RETENTION_DAYS || '30';
  const retentionDays = Number(retentionDaysStr);
  if (!Number.isInteger(retentionDays) || retentionDays < 1) {
    throw new Error(`Invalid INGEST_RETENTION_DAYS: "${retentionDaysStr}" must be an integer of at least 1`);
  }

  const profiles = resolveProfiles();
  const toolDirs = new Map(
    [...profiles].map(([type, list]) => [type, list.map((p) => p.root)] as const)
  );

  const config: IngestConfig = {
    port,
    host,
    dbPath,
    logLevel,
    retentionDays,
    profiles,
    toolDirs,
  };

  logger.debug('Configuration loaded:', {
    port: config.port,
    host: config.host,
    dbPath: config.dbPath,
    logLevel: config.logLevel,
    retentionDays: config.retentionDays,
    profiles: Object.fromEntries(config.profiles),
  });

  return config;
}

/**
 * Get cached configuration or load if not cached
 * @throws Error if configuration is invalid
 */
export function getConfig(): IngestConfig {
  if (!cachedConfig) {
    cachedConfig = loadConfig();
  }
  return cachedConfig;
}
