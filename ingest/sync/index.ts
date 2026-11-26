/**
 * Ingest Sync Layer
 *
 * Orchestrates sync operations between parsers and the database.
 * Handles session upserts, message insertion, and source-level sync.
 * Provider-specific steps (discovery, parsing) go through ingest/providers.
 *
 * @module ingest/sync
 */

import * as fs from 'fs';
import * as path from 'path';
import { getDatabase } from '../db';
import { retentionCutoffIso } from '../db/retention';
import { isPinnedFile } from '../db/pins';
import { indexRetentionDays } from '../config/claude-cleanup';
import { isWithinRoot } from '../providers/jsonl-discovery';
import { sseManager } from '../src/sse';
import { PROVIDERS } from '../providers';
import {
  cursorAfterFullParse,
  decideCursorSync,
  tryGetFileSnapshot,
} from './cursor';
import type { ParseResult } from '../parser/types';
import { appendSessionDeltaToDatabase, writeSessionToDatabase } from './session-writer';
import type {
  CursorDecision,
  FileSnapshot,
  FileSnapshotWithIdentity,
  SyncProgressEvent,
  SyncResult,
  SyncSourceOptions,
  SyncSourceType,
} from './types';

export * from './types';
export {
  decideCursorSync,
  getIngestFileCursor,
  readFileSnapshotWithIdentity,
} from './cursor';
export { appendSessionDeltaToDatabase, computeFileHash, writeSessionToDatabase } from './session-writer';

// ============================================================================
// Sync Results
// ============================================================================

function createSyncResult(): SyncResult {
  return {
    sessionsInserted: 0,
    sessionsUpdated: 0,
    messagesInserted: 0,
    toolCallsInserted: 0,
    toolResultEventsInserted: 0,
    errors: [],
    metrics: {
      filesConsidered: 0,
      filesSkippedBeforeParse: 0,
      filesParsed: 0,
      filesParsedFully: 0,
      filesParsedIncrementally: 0,
      incrementalFallbacks: 0,
      largestFileBytes: 0,
    },
  };
}

function mergeSyncResult(target: SyncResult, result: SyncResult): void {
  target.sessionsInserted += result.sessionsInserted;
  target.sessionsUpdated += result.sessionsUpdated;
  target.messagesInserted += result.messagesInserted;
  target.toolCallsInserted += result.toolCallsInserted;
  target.toolResultEventsInserted += result.toolResultEventsInserted;
  target.errors.push(...result.errors);

  if (target.metrics && result.metrics) {
    target.metrics.filesConsidered += result.metrics.filesConsidered;
    target.metrics.filesSkippedBeforeParse += result.metrics.filesSkippedBeforeParse;
    target.metrics.filesParsed += result.metrics.filesParsed;
    target.metrics.filesParsedFully = (target.metrics.filesParsedFully ?? 0) + (result.metrics.filesParsedFully ?? 0);
    target.metrics.filesParsedIncrementally = (target.metrics.filesParsedIncrementally ?? 0) + (result.metrics.filesParsedIncrementally ?? 0);
    target.metrics.incrementalFallbacks = (target.metrics.incrementalFallbacks ?? 0) + (result.metrics.incrementalFallbacks ?? 0);
    target.metrics.largestFileBytes = Math.max(
      target.metrics.largestFileBytes,
      result.metrics.largestFileBytes
    );
  }
}

function recordFileConsidered(result: SyncResult, snapshot?: FileSnapshot): void {
  if (!result.metrics) return;
  result.metrics.filesConsidered += 1;
  if (snapshot) {
    result.metrics.largestFileBytes = Math.max(result.metrics.largestFileBytes, snapshot.size);
  }
}

function recordFileSkippedBeforeParse(result: SyncResult): void {
  if (!result.metrics) return;
  result.metrics.filesSkippedBeforeParse += 1;
}

function recordFileParsed(result: SyncResult, mode: 'full' | 'incremental' = 'full'): void {
  if (!result.metrics) return;
  result.metrics.filesParsed += 1;
  if (mode === 'incremental') {
    result.metrics.filesParsedIncrementally = (result.metrics.filesParsedIncrementally ?? 0) + 1;
  } else {
    result.metrics.filesParsedFully = (result.metrics.filesParsedFully ?? 0) + 1;
  }
}

function recordIncrementalFallback(result: SyncResult): void {
  if (!result.metrics) return;
  result.metrics.incrementalFallbacks = (result.metrics.incrementalFallbacks ?? 0) + 1;
}

function buildProgressEvent(
  sourceType: SyncSourceType,
  filePath: string,
  snapshot: FileSnapshot | undefined,
  result: SyncResult,
  currentOffset: number
): SyncProgressEvent {
  return {
    sourceType,
    filePath,
    fileSize: snapshot?.size ?? 0,
    currentOffset,
    filesConsidered: result.metrics?.filesConsidered ?? 0,
    filesSkippedBeforeParse: result.metrics?.filesSkippedBeforeParse ?? 0,
    filesParsed: result.metrics?.filesParsed ?? 0,
    largestFileBytes: result.metrics?.largestFileBytes ?? 0,
  };
}

// ============================================================================
// Source Sync Orchestration
// ============================================================================

interface SyncFileCandidate {
  filePath: string;
  project: string;
  mtimeMs: number;
}

async function collectSessionFileCandidates(
  sources: Array<{ path: string; error?: string; sessionCount: number }>,
  sourceType: SyncSourceType,
  opts: SyncSourceOptions
): Promise<SyncFileCandidate[]> {
  const fsp = await import('fs/promises');
  const { getConfig } = await import('../config');
  const roots = getConfig().toolDirs.get(sourceType) ?? [];
  const candidates: SyncFileCandidate[] = [];

  for (const source of sources) {
    if (source.error || source.sessionCount === 0) continue;

    let files: string[];
    try {
      files = await fsp.readdir(source.path);
    } catch {
      continue;
    }

    for (const file of files) {
      if (!PROVIDERS[sourceType].isSessionFile(file)) continue;

      const filePath = path.join(source.path, file);
      let mtimeMs = 0;
      if (opts.sortByMtimeDesc || typeof opts.limit === 'number') {
        try {
          const stats = await fsp.stat(filePath);
          mtimeMs = stats.mtimeMs;
        } catch {
          // Keep candidate with lowest priority; parser will report read errors.
        }
      }

      candidates.push({
        filePath,
        project: PROVIDERS[sourceType].projectFromPath(filePath, roots),
        mtimeMs,
      });
    }
  }

  if (opts.sortByMtimeDesc || typeof opts.limit === 'number') {
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs || a.filePath.localeCompare(b.filePath));
  }

  if (typeof opts.limit === 'number') {
    return candidates.slice(0, Math.max(0, opts.limit));
  }

  return candidates;
}

/**
 * Sync all sessions from a source type
 *
 * Orchestrates full sync pipeline: discover sources → parse files → write to database.
 *
 * @param sourceType - Type of source to sync
 * @param options - Optional sync options (force, limit, ordering, observer)
 * @returns SyncResult with aggregated counts and errors
 */
export async function syncSource(
  sourceType: SyncSourceType,
  options?: SyncSourceOptions
): Promise<SyncResult> {
  const opts: SyncSourceOptions = options ?? {};

  let result: SyncResult;

  // Known source types only: an unknown source has no parser
  if (PROVIDERS[sourceType]) {
    result = await syncProviderSource(sourceType, opts);
  } else {
    result = {
      sessionsInserted: 0,
      sessionsUpdated: 0,
      messagesInserted: 0,
      toolCallsInserted: 0,
      toolResultEventsInserted: 0,
      errors: [`Unknown source type: ${sourceType}`],
    };
  }

  return result;
}


async function collectPathFileCandidates(
  sourceType: SyncSourceType,
  paths: string[]
): Promise<SyncFileCandidate[]> {
  const { getConfig } = await import('../config');
  const roots = getConfig().toolDirs.get(sourceType) ?? [];
  const candidates: SyncFileCandidate[] = [];

  for (const rawPath of Array.from(new Set(paths))) {
    const filePath = path.resolve(rawPath);
    const fileName = path.basename(filePath);

    if (!PROVIDERS[sourceType].isSessionFile(fileName)) continue;
    if (roots.length > 0 && !roots.some((root) => isWithinRoot(filePath, root))) continue;
    if (!fs.existsSync(filePath)) continue;

    candidates.push({
      filePath,
      project: PROVIDERS[sourceType].projectFromPath(filePath, roots),
      mtimeMs: 0,
    });
  }

  return candidates.sort((a, b) => a.filePath.localeCompare(b.filePath));
}

/** What sync leaves out: files not indexed and older than the cutoff, except the kept ones. */
interface RetentionRule {
  cutoff: string;
  /** True for the transcript of a pinned mission: indexed however old */
  isKept: (filePath: string) => boolean;
}

/**
 * The retention rule now, or null when the config has no retention (tests
 * that mock the config).
 * WHY the profile settings: the index keeps sessions as long as the longest
 * cleanupPeriodDays of the profiles (config/claude-cleanup.ts).
 * WHY the pins: a pinned transcript keeps its old file time, and a rebuild of
 * the index must find it again.
 */
async function currentRetention(): Promise<RetentionRule | null> {
  const { getConfig } = await import('../config');
  const config = getConfig();
  if (!config.retentionDays) return null;
  const days = indexRetentionDays(config.retentionDays, [...(config.profiles?.values() ?? [])].flat());
  return {
    cutoff: retentionCutoffIso(days),
    // Asked only for an old file that is not indexed, so most syncs read no pin.
    isKept: (filePath) => isPinnedFile(getDatabase(), filePath),
  };
}

async function parseAndWriteCandidate(
  sourceType: SyncSourceType,
  candidate: SyncFileCandidate,
  opts: SyncSourceOptions,
  totalResult: SyncResult,
  retention: RetentionRule | null = null
): Promise<void> {
  const filePath = candidate.filePath;
  const snapshot = tryGetFileSnapshot(filePath);
  recordFileConsidered(totalResult, snapshot);
  opts.observer?.onFileStart?.(buildProgressEvent(sourceType, filePath, snapshot, totalResult, 0));

  let fullReparseReason: string | null = null;
  const decision = decideCursorSync(sourceType, filePath, snapshot, opts);
  // A file that is not indexed and was not touched within the retention
  // period stays out: retention deleted it, or it is too old to keep. A
  // pinned transcript does not.
  const outsideRetention =
    decision.type === 'full_reparse' &&
    decision.reason === 'no_cursor' &&
    retention !== null &&
    snapshot !== undefined &&
    snapshot.mtimeIso < retention.cutoff &&
    !retention.isKept(filePath);
  if (decision.type === 'skip_unchanged' || outsideRetention) {
    recordFileSkippedBeforeParse(totalResult);
    opts.observer?.onFileComplete?.(
      buildProgressEvent(sourceType, filePath, snapshot, totalResult, snapshot?.size ?? 0)
    );
    return;
  }

  if (decision.type === 'incremental_append') {
    opts.observer?.onFileProgress?.(
      buildProgressEvent(sourceType, filePath, snapshot, totalResult, decision.cursor.fileSize)
    );
    const incrementalResult = await parseIncrementalAppendCandidate(
      sourceType,
      candidate,
      decision,
      totalResult
    );
    if (incrementalResult.handled) {
      opts.observer?.onFileComplete?.(
        buildProgressEvent(sourceType, filePath, snapshot, totalResult, decision.snapshot.size)
      );
      return;
    }
    fullReparseReason = incrementalResult.fallbackReason || 'incremental_append_fallback';
  } else {
    fullReparseReason = decision.reason;
  }

  await parseFullCandidate(
    sourceType,
    candidate,
    opts,
    totalResult,
    snapshot,
    fullReparseReason
  );
  opts.observer?.onFileComplete?.(
    buildProgressEvent(sourceType, filePath, snapshot, totalResult, snapshot?.size ?? 0)
  );
}

/**
 * Parse a whole file and write its rows and cursor in one transaction.
 *
 * WHY no content hash: decideCursorSync already compared size, mtime and
 * identity, so reading the file again to hash it only cost time. The cache
 * key is the parser version with the size and mtime read before the parse.
 */
async function parseFullCandidate(
  sourceType: SyncSourceType,
  candidate: SyncFileCandidate,
  opts: SyncSourceOptions,
  totalResult: SyncResult,
  snapshot: FileSnapshotWithIdentity | undefined,
  fallbackReason: string | null = null
): Promise<void> {
  const filePath = candidate.filePath;
  const parseResult = await PROVIDERS[sourceType].parseSession(filePath, candidate.project);
  recordFileParsed(totalResult, 'full');
  // A title from the provider (a /rename) wins; else the first prompt names the session.
  parseResult.session.name = parseResult.session.name || (PROVIDERS[sourceType].sessionName?.(parseResult.messages) ?? '');
  parseResult.session.project = extractProjectFromParsedSession(parseResult, candidate.project);
  const writeResult = writeSessionToDatabase(parseResult, undefined, filePath, {
    force: opts.force,
    ...(snapshot && {
      cacheFileHash: `${PROVIDERS[sourceType].parserVersion}:${sourceType}:size=${snapshot.size}:mtime=${snapshot.mtimeIso}`,
      fileSnapshot: snapshot,
      cursor: cursorAfterFullParse(sourceType, filePath, parseResult, snapshot, fallbackReason),
    }),
  });
  mergeSyncResult(totalResult, writeResult);
}

async function parseIncrementalAppendCandidate(
  sourceType: SyncSourceType,
  candidate: SyncFileCandidate,
  decision: Extract<CursorDecision, { type: 'incremental_append' }>,
  totalResult: SyncResult
): Promise<{ handled: boolean; fallbackReason?: string }> {
  const filePath = candidate.filePath;
  const delta = await PROVIDERS[sourceType].parseSessionAppend(filePath, candidate.project, {
    state: decision.state,
    startOrdinal: decision.startOrdinal,
    startTurnIndex: decision.startTurnIndex,
    sessionId: decision.cursor.sessionId || undefined,
    parserVersion: PROVIDERS[sourceType].parserVersion,
  });

  // No complete record yet (a line still being written): nothing to write.
  if (!delta) {
    recordFileSkippedBeforeParse(totalResult);
    return { handled: true };
  }

  if (delta.requiresFullReparse) {
    recordIncrementalFallback(totalResult);
    return { handled: false, fallbackReason: delta.fallbackReason || 'incremental_parser_fallback' };
  }

  const writeResult = appendSessionDeltaToDatabase(delta, getDatabase(), filePath, decision);
  if (writeResult.errors.length > 0) {
    recordIncrementalFallback(totalResult);
    return { handled: false, fallbackReason: `append_writer_failed:${writeResult.errors[0]}` };
  }

  recordFileParsed(totalResult, 'incremental');
  mergeSyncResult(totalResult, writeResult);
  return { handled: true };
}

/**
 * Sync only explicitly changed session file paths for a source type.
 *
 * This is the watcher hot path: it intentionally avoids source-wide discovery
 * and full history parsing for unrelated files.
 */
export async function syncPaths(
  sourceType: SyncSourceType,
  paths: string[],
  options?: SyncSourceOptions
): Promise<SyncResult> {
  const opts = options ?? {};
  const totalResult = createSyncResult();
  const retention = await currentRetention();

  try {
    const candidates = await collectPathFileCandidates(sourceType, paths);
    for (const candidate of candidates) {
      try {
        await parseAndWriteCandidate(sourceType, candidate, opts, totalResult, retention);
      } catch (err) {
        totalResult.errors.push(`Failed to sync changed ${sourceType} path ${candidate.filePath}: ${err}`);
      }
    }
  } catch (err) {
    totalResult.errors.push(`Failed to collect changed ${sourceType} paths: ${err}`);
  }

  // The frontend refetches its lists on sync_complete. A watcher sync that
  // changed nothing must not make it refetch. Full scans always send it: it
  // also tells the frontend that an indexing phase may have ended.
  if (totalResult.sessionsInserted + totalResult.sessionsUpdated + totalResult.errors.length > 0) {
    sseManager.emit('sync_complete', {
      source: sourceType,
      sessionsInserted: totalResult.sessionsInserted,
      sessionsUpdated: totalResult.sessionsUpdated,
      errors: totalResult.errors.length,
    });
  }

  return totalResult;
}

/**
 * The project of a parsed session: its recorded cwd, else the parser's
 * project, else the first message cwd, else the path fallback.
 */
function extractProjectFromParsedSession(
  parseResult: ParseResult,
  fallbackProject: string
): string {
  if (parseResult.session.cwd?.trim()) {
    return parseResult.session.cwd.trim()
  }

  if (parseResult.session.project && parseResult.session.project !== 'default') {
    return parseResult.session.project
  }

  const cwd = parseResult.messages
    .map(m => m.sourceMetadata.cwd?.trim())
    .find((value): value is string => Boolean(value))

  return cwd || fallbackProject || 'default'
}

// ============================================================================
// Provider Sync
// ============================================================================

/**
 * Sync every session file of one provider.
 *
 * Discovers the provider's session directories, then parses and writes each
 * changed file. Parser errors are captured in SyncResult.errors.
 */
async function syncProviderSource(
  sourceType: SyncSourceType,
  opts: SyncSourceOptions
): Promise<SyncResult> {
  const { discoverSources } = await import('./sources');

  const displayName = PROVIDERS[sourceType].displayName;
  const sources = await discoverSources(sourceType);
  const totalResult = createSyncResult();
  const retention = await currentRetention();

  try {
    const candidates = await collectSessionFileCandidates(sources, sourceType, opts);

    for (const candidate of candidates) {
      try {
        await parseAndWriteCandidate(sourceType, candidate, opts, totalResult, retention);
      } catch (err) {
        totalResult.errors.push(
          `Failed to parse ${displayName} session ${candidate.filePath}: ${err}`
        );
      }
      await opts.betweenFiles?.();
    }
  } catch (err) {
    totalResult.errors.push(`Failed to collect ${displayName} session files: ${err}`);
  }

  sseManager.emit('sync_complete', {
    source: sourceType,
    sessionsInserted: totalResult.sessionsInserted,
    sessionsUpdated: totalResult.sessionsUpdated,
    errors: totalResult.errors.length,
  });

  return totalResult;
}
