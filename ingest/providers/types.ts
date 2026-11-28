/**
 * Ingest Provider Contract
 *
 * WHAT: the interface one agent tool (a "provider", such as Claude Code)
 * implements so the ingest service can find, watch and parse its sessions.
 *
 * WHY: sync, discovery, the watcher and the sources API call providers only
 * through this interface and the PROVIDERS registry (./index.ts). They hold
 * no provider-specific code, so a new provider is one new module here.
 *
 * To add a provider:
 *   1. Add its id to TRACE_SOURCES in types/trace.ts.
 *   2. Implement IngestProvider in ingest/providers/<id>/index.ts and add it to PROVIDERS.
 *   3. Fill the frontend entries the compiler asks for (SOURCE_LABELS,
 *      AGENT_TOOL_DEFINITIONS in lib/agent-tools/registry.ts).
 *   4. Add fixtures to CONTRACT_FIXTURES (./provider-contract.test.ts): the
 *      append parser must give the same rows as the full parser.
 */

import type Database from 'better-sqlite3';
import type { BackgroundJob, DialogView, ToolFamily } from '@/types/hive';
import type { MissionTimeline } from '@/types/missions';
import type { TraceMessage, TraceSource } from '@/types/trace';
import type {
  IncrementalParseDelta,
  IncrementalParseOptions,
  ParseResult,
} from '../parser/types';

export type { ProviderCursorState } from '../parser/types';

/**
 * A directory that holds session files, found by a provider's discover().
 */
export interface DiscoveredSource {
  type: TraceSource;
  path: string;
  sessionCount: number;
  lastSyncAt?: string;
  error?: string;
}

/**
 * Where a provider's session files live.
 * Resolution order (ingest/config/tool-dirs.ts): the profiles env var, else the defaults.
 */
export interface ProviderDirs {
  /** Default roots, relative to the home directory. */
  defaultDirs: string[];
  /**
   * Optional named profiles (several config dirs of the same tool, such as two
   * Claude Code accounts). When set, they replace defaultDirs.
   * Each profile dir holds its sessions in `subdir`.
   */
  profiles?: {
    /** Env var with `name=dir,name=dir`, such as CLAUDE_PROFILES. */
    envVar: string;
    /** Sessions dir inside each profile dir, such as `projects`. */
    subdir: string;
  };
}

/** What the Hive shows for one tool call. */
export interface LiveToolInfo {
  /** What the bee holds. */
  family: ToolFamily;
  /** Short MCP server name, for an MCP tool. */
  server?: string;
  /** One-line summary of the input. */
  input: string;
}

/** The work a session has going on without its user (Jobs tab, sidebar ring). */
export interface BackgroundWork {
  /** Background jobs that still run. */
  backgroundJobs: number;
  /** When a pending wake-up fires (ISO), null when none. */
  wakeAt: string | null;
  /** Running jobs and crons, with the wake-up as the last job. */
  jobs: BackgroundJob[];
}

/**
 * The provider rules behind the Hive (GET /api/v1/live-agents) and the Jobs
 * tab. WHY in the provider: each rule keys on the tool's own tool names,
 * record types or UI text, so the live-agents API holds none of them.
 */
export interface LiveSignals {
  /** SQL over `tool_calls tc` that gives the input field that best tells what a tool does. */
  inputHintSql: string;
  /** Family, MCP server and input summary of one tool call. */
  describeTool(toolName: string, hint: string | null): LiveToolInfo;
  /** Content prefixes of the parser's system messages for a compaction and an interrupt. */
  systemMarkers: { compaction: string; interrupted: string };
  /** True when the last lines of a session file show that its process exited. */
  exitedFromTail(tailLines: readonly string[]): boolean;
  /** The context window a session runs with, from its model and largest context seen. */
  contextWindowFor(model: string | undefined, maxContextSeen: number): number;
  /** True when a terminal screen shows a dialog that waits for the user's approval. */
  showsApprovalDialog(screen: string): boolean;
  /** True when a terminal screen shows a question that waits for the user's answer. */
  showsQuestionDialog(screen: string): boolean;
  /** The permission prompt or question on a terminal screen, to show and answer it; null when none can be read. */
  readDialog(screen: string): DialogView | null;
  /** True when a terminal screen shows the place for the user's own text, after the key of the dialog's text option. */
  answerFieldOpen(screen: string, dialog: Pick<DialogView, 'kind' | 'textKey'>): boolean;
  /** Skills the session loaded since its last compaction. */
  loadedSkills(db: Database.Database, sessionId: string): string[];
  /** Background jobs, crons and a pending wake-up of a session. */
  readBackground(db: Database.Database, sessionId: string, nowMs: number, processStartMs?: number): BackgroundWork;
  /** The turns and background jobs of some sessions since a time, for the Missions timeline. */
  readTimeline(db: Database.Database, sessionIds: readonly string[], sinceMs: number, nowMs: number): MissionTimeline;
}

export interface IngestProvider {
  /** Provider id. Stored in the DB `source` column and used in URLs. */
  id: TraceSource;
  /** Human name for logs and error messages. */
  displayName: string;
  /**
   * Version of this provider's parser output, stored with each file cursor.
   * WHY per provider: a new value reparses only this provider's files on the
   * next sync. Change it whenever the parser output changes.
   */
  parserVersion: string;
  /** Where to look for session files. */
  dirs: ProviderDirs;
  /** Find the session directories under the given roots. Never throws; errors go in `error`. */
  discover(roots: string[]): Promise<DiscoveredSource[]>;
  /** True when a file name inside a session directory is a session file. */
  isSessionFile(fileName: string): boolean;
  /**
   * Fallback project name from the file path. Sync prefers the cwd recorded in the session.
   * @param roots - The provider's configured roots (see `dirs`)
   */
  projectFromPath(filePath: string, roots: string[]): string;
  /**
   * Optional display name from the session's messages (for example its first
   * real prompt), used when the parser gave no title. Sync calls it for a full
   * parse and for an append delta of a session that has no name yet.
   * Without it, such a session keeps an empty name.
   *
   * @returns The name, or '' when no message names the session
   */
  sessionName?(messages: TraceMessage[]): string;
  /** Live-state rules for the Hive and the Jobs tab. */
  live: LiveSignals;
  /**
   * Parse a whole session file. Set `cursorState` on the result to allow
   * appends: sync stores it and passes it back to parseSessionAppend.
   */
  parseSession(filePath: string, project: string): Promise<ParseResult>;
  /**
   * Parse what was added to the file since `options.state`.
   *
   * Sync calls it only when the file grew and kept its identity (inode,
   * device), and handles truncation and replacement itself. The delta must
   * give the same rows as a full parse would (see provider-contract.test.ts).
   *
   * @returns The delta with the next state in `cursorUpdate.state`; null when
   *          no complete record was added (for example, a line still being
   *          written); a delta with `requiresFullReparse: true` when an append
   *          is not safe.
   */
  parseSessionAppend(
    filePath: string,
    project: string,
    options: IncrementalParseOptions
  ): Promise<IncrementalParseDelta | null>;
}
