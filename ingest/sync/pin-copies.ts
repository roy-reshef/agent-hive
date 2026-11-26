/**
 * Copies of the transcripts of pinned missions.
 *
 * WHAT: AgentHive keeps a copy of the transcript of the newest session of
 * each pinned mission: the .jsonl file and its session folder (subagents,
 * tool results), in <data dir>/pinned/<session id>/. keepPinCopy copies a
 * transcript that changed, and puts back a transcript that is gone.
 * syncPinCopies does that for every pin and removes the copies that no pin
 * names any more.
 * WHY: Claude Code deletes transcripts older than cleanupPeriodDays (default
 * 30 days) in each profile. A pin in AgentHive cannot stop that, and without
 * the file `claude --resume` cannot continue the session, and a rebuild of
 * the index loses it.
 * WHY the copies keep the file times: the pages sort by the file time, so a
 * transcript that comes back must not look new.
 *
 * @module ingest/sync/pin-copies
 */

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'fs';
import path from 'path';
import type Database from 'better-sqlite3';
import { movePinsToNewest, type ProfileOf } from '../db/pins.js';
import { isValidSessionId } from '../api/params.js';
import { logger } from '../logger.js';

/** What keepPinCopy did. */
export type PinCopyResult = 'copied' | 'restored' | 'unchanged' | 'missing';

/**
 * The folder of the copies: next to the DB file.
 *
 * @param dbPath - The DB file (IngestConfig.dbPath)
 */
export function pinCopiesDir(dbPath: string): string {
  return path.join(path.dirname(dbPath), 'pinned');
}

/** The session folder that claude keeps next to a transcript (subagents, tool results). */
function sessionFolderOf(filePath: string, sessionId: string): string {
  return path.join(path.dirname(filePath), sessionId);
}

/**
 * Copy one transcript when it changed, or put it back when it is gone.
 *
 * @param copiesDir - The folder of the copies
 * @param sessionId - The session; the name of its copy folder
 * @param filePath  - Its transcript
 */
export function keepPinCopy(copiesDir: string, sessionId: string, filePath: string): PinCopyResult {
  // The id is a folder name here: refuse anything that is not a session id.
  if (!isValidSessionId(sessionId) || path.basename(sessionId) !== sessionId) return 'missing';
  const copyDir = path.join(copiesDir, sessionId);
  const copyFile = path.join(copyDir, path.basename(filePath));
  const copyFolder = path.join(copyDir, 'session');
  const folder = sessionFolderOf(filePath, sessionId);
  const options = { recursive: true, force: true, preserveTimestamps: true };

  if (existsSync(filePath)) {
    if (existsSync(copyFile) && statSync(copyFile).mtimeMs === statSync(filePath).mtimeMs) return 'unchanged';
    mkdirSync(copyDir, { recursive: true });
    cpSync(filePath, copyFile, options);
    if (existsSync(folder)) cpSync(folder, copyFolder, options);
    return 'copied';
  }
  if (!existsSync(copyFile)) return 'missing';
  mkdirSync(path.dirname(filePath), { recursive: true });
  cpSync(copyFile, filePath, options);
  if (existsSync(copyFolder) && !existsSync(folder)) cpSync(copyFolder, folder, options);
  return 'restored';
}

/**
 * Remove the copy of one session.
 *
 * @param copiesDir - The folder of the copies
 * @param sessionId - The session
 */
export function removePinCopy(copiesDir: string, sessionId: string): void {
  if (!isValidSessionId(sessionId) || path.basename(sessionId) !== sessionId) return;
  rmSync(path.join(copiesDir, sessionId), { recursive: true, force: true });
}

/**
 * Keep the copies of every pin: move each pin to the newest session of its
 * mission, copy or put back its transcript, and remove the copies of
 * sessions that no pin names.
 *
 * @param db        - Open DB
 * @param copiesDir - The folder of the copies
 * @param profileOf - Gives the profile of a session file
 * @returns How many transcripts it copied and put back
 */
export function syncPinCopies(db: Database.Database, copiesDir: string, profileOf: ProfileOf): { copied: number; restored: number } {
  const pins = movePinsToNewest(db, profileOf);
  const counts = { copied: 0, restored: 0 };
  for (const pin of pins) {
    try {
      const result = keepPinCopy(copiesDir, pin.sessionId, pin.filePath);
      if (result === 'copied') counts.copied++;
      if (result === 'restored') counts.restored++;
    } catch (err) {
      logger.error(`[pins] Could not keep the copy of session ${pin.sessionId}:`, err);
    }
  }
  const named = new Set(pins.map((pin) => pin.sessionId));
  const folders = existsSync(copiesDir) ? readdirSync(copiesDir) : [];
  for (const folder of folders) if (!named.has(folder)) removePinCopy(copiesDir, folder);
  return counts;
}
