/**
 * Delete a session from the whole system: the Delete button of a session page.
 *
 * WHAT: deletes the files of the session in its Claude Code profile (the
 * transcript, the session folder with its subagents and tool results, its
 * rewind history and its session env), then its rows in AgentHive (see
 * db/delete-session.ts) and the copies of its pins.
 * WHY files first: sync skips a transcript that is gone, so no sync can add
 * the rows again after they are deleted.
 * WHY no delete while a claude may still write the transcript: it would
 * write the file again, and the session would come back.
 * WHY Claude Code's history.jsonl stays: it is one file for all sessions (the
 * prompt history of the up arrow), and a bad write would break it for all.
 *
 * @module ingest/terminal/delete
 */

import path from 'path';
import type Database from 'better-sqlite3';
import { deleteSessionGroup, sessionGroupFiles } from '../db/delete-session.js';
import { configDirOfSessionFile } from './shell.js';
import { removePinCopy } from '../sync/pin-copies.js';
import { isValidSessionId } from '../api/params.js';
import { LIVE_WINDOW_MS } from '../api/sessions.js';

/** What the refusal check knows about a session. */
export interface DeleteFacts {
  /** The session in the DB, or undefined */
  row: { filePath: string; relationshipType: string | null; updatedAt: string } | undefined;
  /** The config dir of its profile, or null when no served profile holds it */
  configDir: string | null;
  /** True when no claude of agenthive tmux runs it or ran it last (a claude there ends first) */
  checkLive: boolean;
  /** True when its transcript ends with the exit record of claude */
  exited: boolean;
  /** Activity after this time counts as live */
  liveSinceIso: string;
}

/** Why a session cannot be deleted, with the HTTP status. */
export interface DeleteRefusal {
  error: string;
  status: 400 | 404 | 409;
}

/**
 * Why a session cannot be deleted now, or null when it can.
 *
 * @param facts - What the DB, tmux and the transcript tell
 */
export function deleteRefusal(facts: DeleteFacts): DeleteRefusal | null {
  const { row } = facts;
  if (!row) return { error: 'Unknown session', status: 404 };
  if (row.relationshipType === 'subagent') {
    return { error: 'This is a subagent: delete its main session, and it goes too', status: 400 };
  }
  if (!facts.configDir) return { error: 'No served profile holds this session', status: 409 };
  if (facts.checkLive && !facts.exited && row.updatedAt >= facts.liveSinceIso) {
    return {
      error: `A claude outside agenthive tmux may still write this session. Exit it first, or try again ${LIVE_WINDOW_MS / 60_000} minutes after its last activity.`,
      status: 409,
    };
  }
  return null;
}

/**
 * The files and folders of a session in its profile.
 *
 * WHY only paths inside the config dir: the paths come from the DB, and a
 * delete must never leave the profile.
 *
 * @param sessionId - The main session
 * @param files     - The transcripts of the session and of its subagents
 * @param configDir - The config dir of its profile
 */
export function sessionPaths(sessionId: string, files: readonly string[], configDir: string): string[] {
  if (!isValidSessionId(sessionId) || path.basename(sessionId) !== sessionId) return [];
  const inside = (file: string) => path.resolve(file).startsWith(`${path.resolve(configDir)}/`);
  const main = files.find((file) => path.basename(file) === `${sessionId}.jsonl`);
  return [
    ...files.filter(inside),
    ...(main && inside(main) ? [path.join(path.dirname(main), sessionId)] : []),
    path.join(configDir, 'file-history', sessionId),
    path.join(configDir, 'session-env', sessionId),
  ];
}

/** What deleteSession needs; tests pass a temp folder and an in-memory DB. */
export interface DeleteDeps {
  db: Database.Database;
  /** The roots of the served profiles (their projects folders) */
  profileRoots: string[];
  /** The folder of the pin copies */
  copiesDir: string;
  /** Removes a file or a folder with all in it; no error when it is not there */
  remove: (target: string) => void;
}

/**
 * Delete a session, its subagents, their files in the profile and their rows.
 * Call deleteRefusal first.
 *
 * @param sessionId - The main session
 * @param deps      - DB, profiles and file removal
 * @returns How many session rows went, or why nothing was deleted
 */
export function deleteSession(sessionId: string, deps: DeleteDeps): { sessions: number } | { error: string } {
  const files = sessionGroupFiles(deps.db, sessionId);
  const main = files.find((file) => file.id === sessionId);
  const configDir = main ? configDirOfSessionFile(main.filePath, deps.profileRoots) : null;
  if (!main || !configDir) return { error: 'No served profile holds this session' };
  for (const target of sessionPaths(sessionId, files.map((file) => file.filePath), configDir)) deps.remove(target);
  const { sessions, pinnedIds } = deleteSessionGroup(deps.db, sessionId);
  for (const id of pinnedIds) removePinCopy(deps.copiesDir, id);
  return { sessions };
}
