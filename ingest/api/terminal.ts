/**
 * Terminal control API.
 *
 *   GET  /api/v1/sessions/:id/terminal          can the dashboard attach? (TerminalAvailability)
 *   GET  /api/v1/sessions/:id/terminal/stream   SSE: attach a new tmux client; events
 *                                               ready {terminalId}, output "<text>", exit {exitCode}
 *   GET  /api/v1/sessions/:id/shell/stream      SSE: start the session's shell if needed, then
 *                                               attach to it; same events as terminal/stream
 *   POST /api/v1/terminal/:terminalId           TerminalMessage: type keys or resize
 *   POST /api/v1/agents                         NewAgentRequest: start a new claude in tmux
 *   GET  /api/v1/agents/:name                   NewAgentStatus: does it run, is its session known
 *   GET  /api/v1/agents/:name/stream            SSE: attach to a new claude by its tmux session
 *                                               name; same events as terminal/stream
 *   POST /api/v1/shells                         NewAgentRequest: start a plain shell in tmux, apart
 *                                               from any session (NewAgentResponse)
 *   GET  /api/v1/shells                         ShellList: the shells from POST /shells that run
 *   GET  /api/v1/shells/:name/stream            SSE: attach to one of them; same events as terminal/stream
 *   POST /api/v1/shells/:name/close             kill one of them (CloseShellResponse)
 *   GET  /api/v1/dirs?path=<folder>              DirListing: the subfolders of a folder, for the
 *                                               New agent dialog (see terminal/dirs.ts)
 *   POST /api/v1/dirs                           CreateDirRequest: create one folder, for the same
 *                                               dialog (CreateDirResponse)
 *   POST /api/v1/sessions/:id/end               end the session's claude and its shell
 *                                               (EndSessionResponse; see terminal/end.ts)
 *   POST /api/v1/sessions/:id/delete            end the session's claude in tmux, then delete the
 *                                               session from its profile and from AgentHive
 *                                               (DeleteSessionResponse; see terminal/delete.ts)
 *   POST /api/v1/sessions/:id/jobs/cancel       CancelJobRequest: ask the session's claude to
 *                                               stop one job (CancelJobResponse; see
 *                                               terminal/job-cancel.ts)
 *   POST /api/v1/sessions/:id/answer            AnswerDialogRequest: answer the permission prompt
 *                                               or question on the session's pane, when it still
 *                                               shows that dialog (AnswerDialogResponse; see
 *                                               terminal/dialog-answer.ts)
 *   GET  /api/v1/sessions/:id/continue          ContinueOptions: for a session without a claude in
 *                                               tmux, its folder and whether it can resume
 *   POST /api/v1/sessions/:id/continue          ContinueRequest: resume it, or start a new claude
 *                                               in its folder, with its profile (NewAgentResponse;
 *                                               see terminal/continue.ts)
 *
 * WHAT: the browser sees and types into the same claude process as the
 * terminal tab, through a tmux client that ingest runs in a pseudo-terminal.
 * The shell route gives a plain shell in the session's directory the same
 * way (see terminal/shell.ts). The agents routes start a new claude, and
 * show it before claude has a session in the DB (see terminal/agent.ts).
 *
 * WHY SSE + POST and not a WebSocket: the BFF already passes SSE through, and
 * all browser requests stay on the one BFF path, behind one set of checks.
 * Every route needs the control token (see terminal/control.ts); without a
 * token terminal control is off.
 *
 * @module ingest/api/terminal
 */

import { execFile } from 'child_process';
import { mkdirSync, readdirSync, rmSync } from 'fs';
import os from 'os';
import { promisify } from 'util';
import { Hono, type Context } from 'hono';
import { streamSSE } from 'hono/streaming';
import {
  TERMINAL_MAX_CELLS,
  TERMINAL_MAX_INPUT_CHARS,
  TERMINAL_MIN_CELLS,
  AGENT_NAME_REGEX,
  DIALOG_KEY_REGEX,
  DIALOG_SIGNATURE_REGEX,
  JOB_KEY_REGEX,
  SHELL_NAME_REGEX,
  isAnswerText,
  type AnswerDialogRequest,
  type AnswerDialogResponse,
  type CancelJobResponse,
  type CloseShellResponse,
  type ContinueOptions,
  type CreateDirResponse,
  type DeleteSessionResponse,
  type DirListing,
  type EndSessionResponse,
  type NewAgentResponse,
  type NewAgentStatus,
  type ShellInfo,
  type ShellList,
  type TerminalAvailability,
  type TerminalMessage,
} from '../../types/terminal.js';
import { CONTROL_TOKEN_HEADER, controlTokenFromEnv, tmuxSocketFromEnv, tokenMatches } from '../terminal/control.js';
import {
  attachArgs,
  killTmuxSession,
  listNewShells,
  listSessionPanes,
  movedSessionPane,
  tmuxEnv,
  tmuxSessionExists,
  type SessionPane,
} from '../terminal/tmux.js';
import { createTerminalHub, loadNodePtySpawn, type SpawnPty, type TerminalHub } from '../terminal/hub.js';
import {
  agentSessionName,
  parseAgentTask,
  profileConfigDir,
  resolveAgentDir,
  startAgentSession,
  type AgentTarget,
} from '../terminal/agent.js';
import { planContinue, readHeadLines, type ContinueError, type ContinuePlan, type ContinueRow } from '../terminal/continue.js';
import { listPins } from '../db/pins.js';
import { keepPinCopy, pinCopiesDir } from '../sync/pin-copies.js';
import { getConfig } from '../config/index.js';
import { logger } from '../logger.js';
import { endAgentSession, type EndTarget } from '../terminal/end.js';
import {
  deleteRefusal as refusalOf,
  deleteSession as deleteFromSystem,
  type DeleteFacts,
  type DeleteRefusal,
} from '../terminal/delete.js';
import { createDir, listDirs } from '../terminal/dirs.js';
import { sendStopRequest, stopRequestText } from '../terminal/job-cancel.js';
import { answerDialog } from '../terminal/dialog-answer.js';
import {
  configDirOfSessionFile,
  ensureShellSession,
  isDirectory,
  newShellName,
  removeFile,
  resolveShellTarget,
  shellSessionName,
  writeEnvFile,
  type ShellTarget,
} from '../terminal/shell.js';
import { getDatabase } from '../db/index.js';
import { listProfiles } from './profiles.js';
import { isValidSessionId } from './params.js';
import { readBackground, sessionExited, signalsOfSession } from './live-agents.js';
import { liveThresholdIso, updatedAtExpr } from './sessions.js';
import type { BackgroundJob } from '../../types/hive.js';

const execFileAsync = promisify(execFile);

/** Same pattern as the other session routes. */
/** Terminal ids are UUIDs (randomUUID). */
const TERMINAL_ID_REGEX = /^[0-9a-f-]{36}$/;
/** An SSE comment this often keeps idle proxies from closing the stream. */
const HEARTBEAT_MS = 25_000;

/** What the routes need. Tests pass fakes. */
export interface TerminalDeps {
  /** Control token; null turns terminal control off. */
  token: string | null;
  /** tmux server name (tmux -L). */
  socket: string;
  /** Session id -> pane of the tagged panes. */
  listPanes: () => Promise<Map<string, SessionPane>>;
  /** Loads the pty spawner (node-pty). */
  loadSpawn: () => Promise<SpawnPty>;
  /** The open terminals. */
  hub: TerminalHub;
  /** Where a session's shell runs, or an error text (see resolveShellTarget). */
  resolveShell: (sessionId: string) => ShellTarget | { error: string };
  /** Start the shell's tmux session unless it runs; rejects when tmux fails. */
  ensureShell: (target: ShellTarget, size: { cols: number; rows: number }) => Promise<void>;
  /** Where a new claude runs, from the dialog's profile and directory, or an error text. */
  resolveAgent: (profile: unknown, cwd: unknown) => AgentTarget | { error: string };
  /** Start a new claude in tmux; rejects when tmux fails. */
  startAgent: (target: AgentTarget, size: { cols: number; rows: number }) => Promise<void>;
  /** Where a new shell from the "+" dialog runs, from its profile and directory, or an error text. ensureShell starts it. */
  resolveNewShell: (profile: unknown, cwd: unknown) => ShellTarget | { error: string };
  /** The shells from the "+" dialog that run (see listNewShells). */
  listShells: () => Promise<ShellInfo[]>;
  /** Kill the tmux session of a shell from the "+" dialog; false when it does not run. */
  closeShell: (name: string) => Promise<boolean>;
  /** Where a new claude for a session runs and whether it can resume, or why nothing can start (see planContinue). */
  planContinue: (sessionId: string) => ContinuePlan | ContinueError;
  /** True when a tmux session with this name runs. */
  agentRunning: (name: string) => Promise<boolean>;
  /** True when the DB has the session. */
  sessionKnown: (sessionId: string) => boolean;
  /** End the claude of a pane and the session's shell; forced when it was killed. */
  endSession: (target: EndTarget) => Promise<{ forced: boolean }>;
  /**
   * Why a session cannot be deleted now, or null (see terminal/delete.ts).
   * checkLive: false when a claude of agenthive tmux runs it, or ran it before /clear.
   */
  deleteRefusal: (sessionId: string, checkLive: boolean) => DeleteRefusal | null;
  /** Delete a session and its subagents from the profile and the DB (see terminal/delete.ts). */
  deleteSession: (sessionId: string) => { sessions: number } | { error: string };
  /** The subfolders of a folder from the dialog, or an error text with its status (see listDirs). */
  listDirs: (folder: unknown) => DirListing | { error: string; status: 400 | 403 | 404 };
  /** Create one folder in a folder from the dialog, or an error text with its status (see createDir). */
  createDir: (folder: unknown, name: unknown) => CreateDirResponse | { error: string; status: 400 | 403 | 409 };
  /** The jobs of a session that still run (see readBackground). */
  runningJobs: (sessionId: string, processStartMs?: number) => BackgroundJob[];
  /** Type a stop request into a claude pane, or say why it did not (see sendStopRequest). */
  sendStopRequest: (paneId: string, text: string) => Promise<{ sent: true } | { error: string }>;
  /** Type the answer to the dialog of a session's pane, or say why it did not (see answerDialog). */
  answerDialog: (sessionId: string, paneId: string, request: AnswerDialogRequest) => Promise<{ sent: true } | { error: string }>;
}

/**
 * The deps of a real ingest run: settings from the env, tmux and node-pty.
 *
 * WHY AGENTHIVE_ROOT: bin/agenthive.js sets it to the repo, which holds the
 * pane script and the tmux config. `pnpm dev` runs from the repo, so the
 * working dir is the fallback.
 *
 * @param env - Process environment
 */
export function defaultTerminalDeps(env: NodeJS.ProcessEnv = process.env): TerminalDeps {
  const socket = tmuxSocketFromEnv(env);
  const repoRoot = env.AGENTHIVE_ROOT || process.cwd();
  const run = (file: string, args: string[], runEnv: NodeJS.ProcessEnv) =>
    execFileAsync(file, args, { timeout: 3_000, env: runEnv });
  /** The dialog's profile as a config dir, and its directory as a full path; or the first error. */
  const resolveDialog = (profile: unknown, cwd: unknown): { cwd: string; configDir: string } | { error: string } => {
    const config = profileConfigDir(profile, listProfiles());
    if ('error' in config) return config;
    const dir = resolveAgentDir(cwd, os.homedir(), isDirectory);
    if ('error' in dir) return dir;
    return { cwd: dir.dir, configDir: config.configDir };
  };
  return {
    token: controlTokenFromEnv(env),
    socket,
    listPanes: () => listSessionPanes(socket),
    loadSpawn: loadNodePtySpawn,
    hub: createTerminalHub(),
    resolveShell: (sessionId) => resolveShellTarget(sessionId, getDatabase(), listProfiles().map((p) => p.root)),
    ensureShell: (target, size) => ensureShellSession(target, size, {
      socket,
      repoRoot,
      shell: env.SHELL || '/bin/bash',
      env,
      run,
      writeEnvFile,
      removeFile,
    }),
    resolveAgent: (profile, cwd) => {
      const target = resolveDialog(profile, cwd);
      return 'error' in target ? target : { name: agentSessionName(target.cwd), ...target };
    },
    startAgent: (target, size) => startAgentSession(target, size, { socket, repoRoot, env, run, writeEnvFile, removeFile }),
    resolveNewShell: (profile, cwd) => {
      const target = resolveDialog(profile, cwd);
      // resolveDialog found a profile of this name, so it is a string.
      return 'error' in target ? target : { name: newShellName(target.cwd), profile: profile as string, ...target };
    },
    listShells: () => listNewShells(socket),
    closeShell: (name) => killTmuxSession(socket, name),
    planContinue: (sessionId) => {
      const db = getDatabase();
      // A pinned transcript that Claude Code deleted comes back first, so the plan can resume it.
      const pin = listPins(db).find((each) => each.sessionId === sessionId);
      if (pin) {
        try {
          keepPinCopy(pinCopiesDir(getConfig().dbPath), pin.sessionId, pin.filePath);
        } catch (err) {
          logger.error(`[pins] Could not put back the transcript of session ${sessionId}:`, err);
        }
      }
      const row = db.prepare(`SELECT cwd, file_path AS filePath, ${updatedAtExpr()} AS updatedAt FROM sessions WHERE id = ?`)
        .get(sessionId) as ContinueRow | undefined;
      return planContinue({
        sessionId,
        row,
        configDir: row ? configDirOfSessionFile(row.filePath, listProfiles().map((p) => p.root)) : null,
        headLines: row ? readHeadLines(row.filePath) : null,
        exited: row ? sessionExited(db, sessionId) : false,
        liveSinceIso: liveThresholdIso(Date.now()),
      }, isDirectory);
    },
    agentRunning: (name) => tmuxSessionExists(socket, name),
    sessionKnown: (sessionId) => getDatabase().prepare('SELECT 1 FROM sessions WHERE id = ?').get(sessionId) !== undefined,
    endSession: (target) => endAgentSession(target, {
      socket,
      run: (file, args) => execFileAsync(file, args, { timeout: 3_000, env: tmuxEnv() }),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    }),
    deleteRefusal: (sessionId, checkLive) => {
      const db = getDatabase();
      const row = db.prepare(
        `SELECT file_path AS filePath, relationship_type AS relationshipType, ${updatedAtExpr()} AS updatedAt FROM sessions WHERE id = ?`,
      ).get(sessionId) as DeleteFacts['row'];
      return refusalOf({
        row,
        configDir: row ? configDirOfSessionFile(row.filePath, listProfiles().map((p) => p.root)) : null,
        checkLive,
        exited: row && checkLive ? sessionExited(db, sessionId) : false,
        liveSinceIso: liveThresholdIso(Date.now()),
      });
    },
    deleteSession: (sessionId) => deleteFromSystem(sessionId, {
      db: getDatabase(),
      profileRoots: listProfiles().map((p) => p.root),
      copiesDir: pinCopiesDir(getConfig().dbPath),
      remove: (target) => rmSync(target, { recursive: true, force: true }),
    }),
    listDirs: (folder) => listDirs(folder, os.homedir(), {
      readdir: (dir) => readdirSync(dir, { withFileTypes: true }),
      isDir: isDirectory,
    }),
    createDir: (folder, name) => createDir(folder, name, os.homedir(), { mkdir: (dir) => mkdirSync(dir), isDir: isDirectory }),
    runningJobs: (sessionId, processStartMs) => readBackground(getDatabase(), sessionId, Date.now(), processStartMs).jobs,
    sendStopRequest: (paneId, text) => sendStopRequest(paneId, text, {
      socket,
      run: (file, args) => execFileAsync(file, args, { timeout: 3_000, env: tmuxEnv() }),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    }),
    answerDialog: (sessionId, paneId, request) => {
      const signals = signalsOfSession(getDatabase(), sessionId);
      return answerDialog(paneId, request, {
        socket,
        run: (file, args) => execFileAsync(file, args, { timeout: 3_000, env: tmuxEnv() }),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        readDialog: (screen) => signals.readDialog(screen),
        answerFieldOpen: (screen, dialog) => signals.answerFieldOpen(screen, dialog),
      });
    },
  };
}

/**
 * Parse a terminal size in cells.
 *
 * @param raw      - Query or body value
 * @param fallback - Used when the value is missing (null: a missing value is invalid)
 * @returns the size, or null when it is not an integer in range
 */
export function parseCells(raw: unknown, fallback: number | null): number | null {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = typeof raw === 'number' ? raw : Number(raw);
  return Number.isInteger(n) && n >= TERMINAL_MIN_CELLS && n <= TERMINAL_MAX_CELLS ? n : null;
}

/**
 * Validate a POST body as a TerminalMessage.
 *
 * @param body - Parsed JSON body
 * @returns the message, or null when it is not valid
 */
export function parseTerminalMessage(body: unknown): TerminalMessage | null {
  if (!body || typeof body !== 'object') return null;
  const msg = body as Record<string, unknown>;
  if (msg.type === 'input') {
    const data = msg.data;
    return typeof data === 'string' && data.length > 0 && data.length <= TERMINAL_MAX_INPUT_CHARS
      ? { type: 'input', data }
      : null;
  }
  if (msg.type === 'resize') {
    const cols = parseCells(msg.cols, null);
    const rows = parseCells(msg.rows, null);
    return cols !== null && rows !== null ? { type: 'resize', cols, rows } : null;
  }
  return null;
}

/**
 * Create the terminal routes.
 *
 * @param deps - Settings, tmux lookup, pty spawner and the terminal registry
 */
export function createTerminalRoutes(deps: TerminalDeps): Hono {
  const routes = new Hono();

  /** A 403/401 response when the request may not control terminals, else null. */
  const deny = (c: Context): Response | null => {
    if (!deps.token) return c.json({ error: 'Terminal control is off' }, 403);
    if (!tokenMatches(deps.token, c.req.header(CONTROL_TOKEN_HEADER))) {
      return c.json({ error: 'Missing or wrong control token' }, 401);
    }
    return null;
  };

  routes.get('/api/v1/sessions/:id/terminal', async (c) => {
    if (!deps.token) return c.json({ available: false, reason: 'disabled' } satisfies TerminalAvailability);
    const denied = deny(c);
    if (denied) return denied;
    const sessionId = c.req.param('id');
    if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
    const panes = await deps.listPanes();
    const moved = movedSessionPane(panes, sessionId);
    const body: TerminalAvailability = panes.has(sessionId)
      ? { available: true }
      : moved
        ? { available: false, reason: 'moved', movedTo: moved.sessionId }
        : { available: false, reason: 'not_in_tmux' };
    return c.json(body);
  });

  /** node-pty's spawn, or a 503 response when it does not load. */
  const loadSpawn = async (c: Context): Promise<SpawnPty | Response> => {
    try {
      return await deps.loadSpawn();
    } catch {
      return c.json({ error: 'Terminal control needs node-pty; run scripts/install.sh' }, 503);
    }
  };

  /** The cols and rows query values, or null when one is out of range. */
  const sizeOf = (c: Context): { cols: number; rows: number } | null => {
    const cols = parseCells(c.req.query('cols'), 80);
    const rows = parseCells(c.req.query('rows'), 24);
    return cols === null || rows === null ? null : { cols, rows };
  };

  routes.get('/api/v1/sessions/:id/terminal/stream', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const sessionId = c.req.param('id');
    if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
    const size = sizeOf(c);
    if (!size) return c.json({ error: 'Invalid terminal size' }, 400);
    const pane = (await deps.listPanes()).get(sessionId);
    if (!pane) return c.json({ error: 'Session does not run in agenthive tmux' }, 404);
    const spawn = await loadSpawn(c);
    if (spawn instanceof Response) return spawn;
    return attachStream(c, spawn, pane.tmuxSession, size);
  });

  // The session's shell: started on first use, then kept in tmux (see terminal/shell.ts).
  routes.get('/api/v1/sessions/:id/shell/stream', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const sessionId = c.req.param('id');
    if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
    const size = sizeOf(c);
    if (!size) return c.json({ error: 'Invalid terminal size' }, 400);
    const target = deps.resolveShell(sessionId);
    if ('error' in target) return c.json({ error: target.error }, 404);
    // Load node-pty first: a shell that no view can attach to would only pile up.
    const spawn = await loadSpawn(c);
    if (spawn instanceof Response) return spawn;
    try {
      await deps.ensureShell(target, size);
    } catch {
      return c.json({ error: 'Could not start the shell in tmux' }, 502);
    }
    return attachStream(c, spawn, target.name, size);
  });

  /**
   * Attach a new tmux client to a tmux session and stream it as SSE.
   *
   * Events: ready {terminalId}, output "<text>", exit {exitCode}. When the
   * browser leaves, only the tmux client dies; what runs in tmux keeps running.
   */
  function attachStream(c: Context, spawn: SpawnPty, tmuxSession: string, { cols, rows }: { cols: number; rows: number }) {
    return streamSSE(c, async (stream) => {
      // One chain keeps the events in order; writes after a disconnect are dropped.
      let chain: Promise<void> = Promise.resolve();
      const send = (event: string, data: string) => {
        chain = chain.then(() => stream.writeSSE({ event, data })).catch(() => undefined);
      };

      const pty = spawn('tmux', attachArgs(deps.socket, tmuxSession), {
        name: 'xterm-256color',
        cols,
        rows,
        env: { ...tmuxEnv(), TERM: 'xterm-256color' },
      });
      const terminalId = deps.hub.add(pty);
      send('ready', JSON.stringify({ terminalId }));

      await new Promise<void>((resolve) => {
        const subscriptions: Array<{ dispose(): void }> = [];
        let finished = false;
        const heartbeat = setInterval(() => {
          chain = chain.then(() => stream.write(': ping\n\n')).then(() => undefined).catch(() => undefined);
        }, HEARTBEAT_MS);
        const finish = () => {
          if (finished) return;
          finished = true;
          clearInterval(heartbeat);
          for (const subscription of subscriptions) subscription.dispose();
          resolve();
        };
        subscriptions.push(pty.onData((data) => send('output', JSON.stringify(data))));
        // The tmux client ended: claude or the shell exited, or the tmux session was closed.
        subscriptions.push(pty.onExit(({ exitCode }) => {
          deps.hub.remove(terminalId);
          send('exit', JSON.stringify({ exitCode }));
          finish();
        }));
        // The browser left: kill only this tmux client; claude or the shell keeps running.
        stream.onAbort(() => {
          deps.hub.close(terminalId);
          finish();
        });
      });
      await chain;
    });
  }

  // A new claude: started from the dashboard's dialog, shown by its tmux session
  // name until claude writes its first record (see terminal/agent.ts).
  routes.post('/api/v1/agents', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return c.json({ error: 'Invalid request' }, 400);
    const cols = parseCells(body.cols, 120);
    const rows = parseCells(body.rows, 32);
    if (cols === null || rows === null) return c.json({ error: 'Invalid terminal size' }, 400);
    const target = deps.resolveAgent(body.profile, body.cwd);
    if ('error' in target) return c.json({ error: target.error }, 400);
    const task = parseAgentTask(body.prompt, body.model);
    if ('error' in task) return c.json({ error: task.error }, 400);
    // Load node-pty first: a claude that no view can show would wait unseen.
    const spawn = await loadSpawn(c);
    if (spawn instanceof Response) return spawn;
    try {
      await deps.startAgent({ ...target, ...task }, { cols, rows });
    } catch {
      return c.json({ error: 'Could not start claude in tmux' }, 502);
    }
    return c.json({ name: target.name } satisfies NewAgentResponse, 201);
  });

  // The New agent dialog's folder browser. WHY behind the token: it shows the
  // folders of this machine.
  routes.get('/api/v1/dirs', (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const listing = deps.listDirs(c.req.query('path'));
    if ('error' in listing) return c.json({ error: listing.error }, listing.status);
    return c.json(listing satisfies DirListing);
  });

  // "New folder" of the same browser. It only creates: no route renames or deletes.
  routes.post('/api/v1/dirs', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return c.json({ error: 'Invalid request' }, 400);
    const created = deps.createDir(body.path, body.name);
    if ('error' in created) return c.json({ error: created.error }, created.status);
    return c.json(created satisfies CreateDirResponse, 201);
  });

  routes.get('/api/v1/agents/:name', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const name = c.req.param('name');
    if (!AGENT_NAME_REGEX.test(name)) return c.json({ error: 'Invalid agent name' }, 400);
    const running = await deps.agentRunning(name);
    const tagged = [...(await deps.listPanes()).entries()].find(([, pane]) => pane.tmuxSession === name);
    const sessionId = running && tagged ? tagged[0] : null;
    const cwd = running ? tagged?.[1].cwd : undefined;
    const status: NewAgentStatus = { running, sessionId, ready: sessionId !== null && deps.sessionKnown(sessionId), ...(cwd && { cwd }) };
    return c.json(status);
  });

  routes.get('/api/v1/agents/:name/stream', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const name = c.req.param('name');
    if (!AGENT_NAME_REGEX.test(name)) return c.json({ error: 'Invalid agent name' }, 400);
    const size = sizeOf(c);
    if (!size) return c.json({ error: 'Invalid terminal size' }, 400);
    if (!(await deps.agentRunning(name))) return c.json({ error: 'This claude does not run any more' }, 404);
    const spawn = await loadSpawn(c);
    if (spawn instanceof Response) return spawn;
    return attachStream(c, spawn, name, size);
  });

  // A new shell from the "+" dialog: the user's shell in a folder, with the
  // chosen profile's env, apart from any session (see terminal/shell.ts).
  // WHY the same checks as POST /agents: both start a process on this machine.
  routes.post('/api/v1/shells', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') return c.json({ error: 'Invalid request' }, 400);
    const cols = parseCells(body.cols, 120);
    const rows = parseCells(body.rows, 32);
    if (cols === null || rows === null) return c.json({ error: 'Invalid terminal size' }, 400);
    const target = deps.resolveNewShell(body.profile, body.cwd);
    if ('error' in target) return c.json({ error: target.error }, 400);
    // Load node-pty first: a shell that no view can show would only pile up.
    const spawn = await loadSpawn(c);
    if (spawn instanceof Response) return spawn;
    try {
      await deps.ensureShell(target, { cols, rows });
    } catch {
      return c.json({ error: 'Could not start the shell in tmux' }, 502);
    }
    return c.json({ name: target.name } satisfies NewAgentResponse, 201);
  });

  // WHY behind the token: the list shows the folders of this machine.
  routes.get('/api/v1/shells', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    return c.json({ shells: await deps.listShells() } satisfies ShellList);
  });

  routes.get('/api/v1/shells/:name/stream', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const name = c.req.param('name');
    if (!SHELL_NAME_REGEX.test(name)) return c.json({ error: 'Invalid shell name' }, 400);
    const size = sizeOf(c);
    if (!size) return c.json({ error: 'Invalid terminal size' }, 400);
    if (!(await deps.agentRunning(name))) return c.json({ error: 'This shell does not run any more' }, 404);
    const spawn = await loadSpawn(c);
    if (spawn instanceof Response) return spawn;
    return attachStream(c, spawn, name, size);
  });

  // Close a shell from the "+" dialog. WHY only SHELL_NAME_REGEX names: this
  // route must never kill a claude or a session shell.
  routes.post('/api/v1/shells/:name/close', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const name = c.req.param('name');
    if (!SHELL_NAME_REGEX.test(name)) return c.json({ error: 'Invalid shell name' }, 400);
    if (!(await deps.closeShell(name))) return c.json({ error: 'This shell does not run any more' }, 404);
    return c.json({ closed: true } satisfies CloseShellResponse);
  });

  // End a session: /exit in its claude pane, a kill after the grace time, and its shell.
  routes.post('/api/v1/sessions/:id/end', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const sessionId = c.req.param('id');
    if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
    const pane = (await deps.listPanes()).get(sessionId);
    if (!pane) return c.json({ error: 'Session does not run in agenthive tmux' }, 404);
    const { forced } = await deps.endSession({
      paneId: pane.paneId,
      tmuxSession: pane.tmuxSession,
      shellSession: shellSessionName(sessionId),
    });
    return c.json({ ended: true, forced } satisfies EndSessionResponse);
  });

  // Delete a session from the whole system. A claude of agenthive tmux that
  // runs it ends first, or else the session's shell closes; then its files in
  // the profile and its rows go (see terminal/delete.ts).
  routes.post('/api/v1/sessions/:id/delete', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const sessionId = c.req.param('id');
    if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
    const panes = await deps.listPanes();
    const pane = panes.get(sessionId);
    const refusal = deps.deleteRefusal(sessionId, !pane && !movedSessionPane(panes, sessionId));
    if (refusal) return c.json({ error: refusal.error }, refusal.status);
    if (pane) {
      await deps.endSession({ paneId: pane.paneId, tmuxSession: pane.tmuxSession, shellSession: shellSessionName(sessionId) });
    } else {
      await deps.closeShell(shellSessionName(sessionId));
    }
    try {
      const result = deps.deleteSession(sessionId);
      if ('error' in result) return c.json({ error: result.error }, 409);
      return c.json({ deleted: true, sessions: result.sessions } satisfies DeleteSessionResponse);
    } catch (err) {
      logger.error(`[delete] Could not delete session ${sessionId}:`, err);
      return c.json({ error: `Could not delete the session: ${err instanceof Error ? err.message : String(err)}` }, 500);
    }
  });

  /**
   * The continue plan of a session from the URL, or the error response.
   * WHY a pane check first: a session that runs in agenthive tmux has its
   * terminal already; a second claude would write to the same transcript.
   * A session whose claude runs another session now (after /clear) also has
   * one: the page opens that claude, so no second claude starts.
   */
  const continuePlanOf = async (c: Context, sessionId: string): Promise<ContinuePlan | Response> => {
    if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
    const panes = await deps.listPanes();
    if (panes.has(sessionId)) {
      return c.json({ error: 'The session runs in agenthive tmux: open its terminal' }, 409);
    }
    const moved = movedSessionPane(panes, sessionId);
    if (moved) {
      return c.json({
        error: 'The claude of this session runs another session now: open its terminal',
        movedTo: moved.sessionId,
      }, 409);
    }
    const plan = deps.planContinue(sessionId);
    return 'error' in plan ? c.json({ error: plan.error }, plan.status) : plan;
  };

  // Continue a session without a claude in tmux. Folder and profile come from
  // the session, never from the browser (see terminal/continue.ts).
  routes.get('/api/v1/sessions/:id/continue', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const plan = await continuePlanOf(c, c.req.param('id'));
    if (plan instanceof Response) return plan;
    const options: ContinueOptions = plan.resumeBlocked === null
      ? { cwd: plan.cwd, resumable: true }
      : { cwd: plan.cwd, resumable: false, reason: plan.resumeBlocked };
    return c.json(options);
  });

  routes.post('/api/v1/sessions/:id/continue', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const sessionId = c.req.param('id');
    const body = await c.req.json().catch(() => null) as Record<string, unknown> | null;
    const mode = body?.mode;
    if (mode !== 'resume' && mode !== 'new') return c.json({ error: 'Invalid mode' }, 400);
    const cols = parseCells(body?.cols, 120);
    const rows = parseCells(body?.rows, 32);
    if (cols === null || rows === null) return c.json({ error: 'Invalid terminal size' }, 400);
    const plan = await continuePlanOf(c, sessionId);
    if (plan instanceof Response) return plan;
    if (mode === 'resume' && plan.resumeBlocked) return c.json({ error: plan.resumeBlocked }, 409);
    // Load node-pty first: a claude that no view can show would wait unseen.
    const spawn = await loadSpawn(c);
    if (spawn instanceof Response) return spawn;
    const target: AgentTarget = { name: plan.name, cwd: plan.cwd, configDir: plan.configDir };
    try {
      await deps.startAgent(mode === 'resume' ? { ...target, resume: sessionId } : target, { cols, rows });
    } catch {
      return c.json({ error: 'Could not start claude in tmux' }, 502);
    }
    return c.json({ name: plan.name } satisfies NewAgentResponse, 201);
  });

  // Cancel one job: the stop request comes from the job in the DB, never from the browser.
  routes.post('/api/v1/sessions/:id/jobs/cancel', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const sessionId = c.req.param('id');
    if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
    const body = await c.req.json().catch(() => null) as { key?: unknown } | null;
    const key = body?.key;
    if (typeof key !== 'string' || !JOB_KEY_REGEX.test(key)) return c.json({ error: 'Invalid job key' }, 400);
    const pane = (await deps.listPanes()).get(sessionId);
    if (!pane) return c.json({ error: 'Session does not run in agenthive tmux' }, 404);
    const job = deps.runningJobs(sessionId, pane.createdAtMs || undefined).find((j) => j.key === key);
    if (!job) return c.json({ error: 'This job does not run any more' }, 409);
    const text = stopRequestText(job);
    if (!text) return c.json({ error: 'This job has no id yet. Try again in a moment.' }, 409);
    const result = await deps.sendStopRequest(pane.paneId, text);
    if ('error' in result) return c.json({ error: result.error }, 409);
    return c.json({ sent: true } satisfies CancelJobResponse);
  });

  // Answer a dialog: the keys go in only while the pane shows the dialog the page showed.
  routes.post('/api/v1/sessions/:id/answer', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const sessionId = c.req.param('id');
    if (!isValidSessionId(sessionId)) return c.json({ error: 'Invalid session ID format' }, 400);
    const body = await c.req.json().catch(() => null) as Partial<Record<keyof AnswerDialogRequest, unknown>> | null;
    const { signature, key, text } = body ?? {};
    if (typeof signature !== 'string' || !DIALOG_SIGNATURE_REGEX.test(signature)) return c.json({ error: 'Invalid dialog signature' }, 400);
    if (typeof key !== 'string' || !DIALOG_KEY_REGEX.test(key)) return c.json({ error: 'Invalid option key' }, 400);
    if (text !== undefined && !isAnswerText(text)) return c.json({ error: 'Your text must be one line of up to 2000 characters' }, 400);
    const pane = (await deps.listPanes()).get(sessionId);
    if (!pane) return c.json({ error: 'Session does not run in agenthive tmux' }, 404);
    const result = await deps.answerDialog(sessionId, pane.paneId, { signature, key, ...(text !== undefined ? { text } : {}) });
    if ('error' in result) return c.json({ error: result.error }, 409);
    return c.json({ sent: true } satisfies AnswerDialogResponse);
  });

  routes.post('/api/v1/terminal/:terminalId', async (c) => {
    const denied = deny(c);
    if (denied) return denied;
    const terminalId = c.req.param('terminalId');
    if (!TERMINAL_ID_REGEX.test(terminalId)) return c.json({ error: 'Invalid terminal ID' }, 400);
    const message = parseTerminalMessage(await c.req.json().catch(() => null));
    if (!message) return c.json({ error: 'Invalid terminal message' }, 400);
    const known = message.type === 'input'
      ? deps.hub.write(terminalId, message.data)
      : deps.hub.resize(terminalId, message.cols, message.rows);
    return known ? c.json({ ok: true }) : c.json({ error: 'Unknown terminal' }, 404);
  });

  return routes;
}
