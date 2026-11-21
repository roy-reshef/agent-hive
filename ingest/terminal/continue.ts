/**
 * Continue a session that has no terminal: resume its conversation, or start
 * a new claude in its folder, with the session's own profile.
 *
 * WHAT: planContinue checks a session (its DB row and transcript) and gives
 * where a new claude runs (tmux name, folder, profile config dir), and whether
 * `claude --resume <id>` can continue the conversation, or why not.
 * WHY the start folder: claude keeps a transcript under
 * `<config dir>/projects/<start folder, each character other than a letter or
 * digit as "-">/`. The DB keeps the last folder the transcript names, which
 * can be another one. Resume runs in the folder whose name matches the
 * transcript's folder, so claude finds the transcript.
 * WHY no resume while the session looks live: a claude in another terminal
 * would write to the same transcript as the new one.
 *
 * @module ingest/terminal/continue
 */

import { closeSync, openSync, readSync } from 'fs';
import path from 'path';
import { agentSessionName, type AgentTarget } from './agent.js';

/**
 * Claude Code session ids (UUIDs). Only these go to `claude --resume`.
 * WHY: subagent ids are not sessions claude can resume, and a value that
 * starts with "-" would read as a flag.
 */
const RESUMABLE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** How much of a transcript's start readHeadLines reads: the first records hold the start folder. */
const HEAD_BYTES = 64 * 1024;

/** The session row that planContinue reads. */
export interface ContinueRow {
  /** sessions.cwd: the last folder the transcript names */
  cwd: string | null;
  /** sessions.file_path: the transcript */
  filePath: string;
  /** The latest activity (ISO, UTC), as the live rule reads it */
  updatedAt: string | null;
}

/** What planContinue knows about a session. The terminal routes read it; tests pass their own. */
export interface ContinueFacts {
  /** The session id from the URL */
  sessionId: string;
  /** Its DB row; undefined when the DB does not know it */
  row: ContinueRow | undefined;
  /** CLAUDE_CONFIG_DIR of the profile that holds the transcript; null when no served profile does */
  configDir: string | null;
  /** The first lines of the transcript; null when the file cannot be read */
  headLines: string[] | null;
  /** True when the claude process of the transcript has exited (its exit record is last) */
  exited: boolean;
  /** Activity at or after this time (ISO, UTC) counts as live */
  liveSinceIso: string;
}

/** Where a new claude for the session runs, and whether it can resume the conversation. */
export interface ContinuePlan extends AgentTarget {
  /** null when `claude --resume` can continue the conversation, else why not (a sentence) */
  resumeBlocked: string | null;
}

/** Why the dashboard cannot start any claude for the session, with the HTTP status. */
export interface ContinueError {
  error: string;
  status: 404 | 409;
}

/**
 * The name of the folder that claude keeps the transcripts of a start folder in.
 *
 * @param folder - The start folder (a full path)
 */
export function projectDirName(folder: string): string {
  return folder.replace(/[^A-Za-z0-9]/g, '-');
}

/**
 * The start folder of a transcript: the first `cwd` of its records whose
 * name (projectDirName) is the folder that holds the file; null when none is.
 *
 * @param headLines - The first lines of the transcript; the last can be cut
 * @param filePath  - The transcript
 */
export function startFolder(headLines: readonly string[], filePath: string): string | null {
  const dirName = path.basename(path.dirname(filePath));
  for (const line of headLines) {
    let cwd: unknown;
    try {
      cwd = (JSON.parse(line) as { cwd?: unknown }).cwd;
    } catch {
      continue;
    }
    if (typeof cwd === 'string' && path.isAbsolute(cwd) && projectDirName(cwd) === dirName) return cwd;
  }
  return null;
}

/**
 * The first lines of a file; null when it cannot be read (for example, it is gone).
 *
 * @param filePath - The transcript
 * @param bytes    - How much of the start to read
 */
export function readHeadLines(filePath: string, bytes: number = HEAD_BYTES): string[] | null {
  let fd: number | undefined;
  try {
    fd = openSync(filePath, 'r');
    const buffer = Buffer.alloc(bytes);
    const length = readSync(fd, buffer, 0, bytes, 0);
    return buffer.subarray(0, length).toString('utf8').split('\n').filter((line) => line.trim());
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/**
 * Why `claude --resume` cannot continue the session; null when it can.
 *
 * @param facts - What is known about the session (with its row)
 * @param start - Its start folder, or null when not known
 * @param cwd   - The folder the new claude runs in
 */
function resumeBlocked(facts: ContinueFacts & { row: ContinueRow }, start: string | null, cwd: string): string | null {
  if (!RESUMABLE_ID.test(facts.sessionId)) return 'Only a main claude session can be resumed.';
  if (!facts.headLines) return 'The transcript file of the session is gone.';
  if (!start) return 'The start folder of the session is not known.';
  if (cwd !== start) return `The start folder ${start} no longer exists.`;
  if (!facts.exited && (facts.row.updatedAt ?? '') >= facts.liveSinceIso) {
    return 'The session looks live in another terminal.';
  }
  return null;
}

/**
 * Where a new claude for a session runs, and whether it can resume the conversation.
 *
 * WHAT: the folder is the start folder when it still exists, else the
 * session's last folder. The profile is the one that holds the transcript.
 * Without a folder or a profile, nothing can start: that is an error.
 *
 * @param facts  - What is known about the session
 * @param isDir  - True when a path is a directory
 * @param random - Four hex characters for the tmux name; a fake in tests
 */
export function planContinue(
  facts: ContinueFacts,
  isDir: (dir: string) => boolean,
  random?: () => string,
): ContinuePlan | ContinueError {
  const { row } = facts;
  if (!row) return { error: 'Unknown session', status: 404 };
  if (!facts.configDir) return { error: 'No served profile holds this session', status: 409 };
  const start = facts.headLines ? startFolder(facts.headLines, row.filePath) : null;
  const lastCwd = row.cwd?.trim();
  const last = lastCwd && path.isAbsolute(lastCwd) ? lastCwd : null;
  const cwd = [start, last].find((dir): dir is string => dir !== null && isDir(dir));
  if (!cwd) return { error: `The session folder no longer exists: ${start ?? last ?? 'unknown'}`, status: 409 };
  return {
    name: agentSessionName(cwd, random),
    cwd,
    configDir: facts.configDir,
    resumeBlocked: resumeBlocked({ ...facts, row }, start, cwd),
  };
}
