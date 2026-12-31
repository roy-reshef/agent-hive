/**
 * Terminal control contract between ingest, the BFF and the browser.
 *
 * WHAT: whether a session has a terminal the dashboard can attach to, and the
 * messages the browser sends to an open terminal.
 */

/** Header that carries the control token from the dashboard server to ingest. */
export const CONTROL_TOKEN_HEADER = 'x-agenthive-token'

/** Why a session has no terminal. */
export type TerminalUnavailableReason =
  /** The dashboard runs without terminal control (`pnpm dev`). */
  | 'disabled'
  /** The session does not run in the agenthive tmux server (or has ended). */
  | 'not_in_tmux'
  /** Its claude still runs in agenthive tmux, as another session now (after /clear or /resume). */
  | 'moved'

/** GET .../sessions/:id/terminal */
export type TerminalAvailability =
  | { available: true }
  | { available: false; reason: Exclude<TerminalUnavailableReason, 'moved'> }
  /** movedTo: the session id that the claude runs now */
  | { available: false; reason: 'moved'; movedTo: string }

/** POST .../terminal/:terminalId body: keys to type, or a new size. */
export type TerminalMessage =
  | { type: 'input'; data: string }
  | { type: 'resize'; cols: number; rows: number }

/** Smallest and largest terminal size, in cells, that ingest accepts. */
export const TERMINAL_MIN_CELLS = 2
export const TERMINAL_MAX_CELLS = 500

/** Most characters one input message may carry (a large paste is split). */
export const TERMINAL_MAX_INPUT_CHARS = 64 * 1024

/** tmux session name of a claude started by `agenthive claude` or the dashboard: claude-<folder>-<4 hex>. */
export const AGENT_NAME_REGEX = /^claude-[A-Za-z0-9_-]{1,120}$/

/**
 * tmux session name of a shell started from the "+" dialog: term-<folder>-<4 hex>.
 * WHY not "shell-": that prefix holds the session shells (shell-<session id>),
 * and the shell list must not show them.
 */
export const SHELL_NAME_REGEX = /^term-[A-Za-z0-9_-]{1,120}$/

/** One shell started from the "+" dialog that still runs, for the left bar. */
export interface ShellInfo {
  /** tmux session name (SHELL_NAME_REGEX) */
  name: string
  /** The folder it started in */
  startDir: string
  /** The folder it is in now (after a cd) */
  currentDir: string
  /** The profile it started with; missing on a shell that an older agenthive started */
  profile?: string
}

/** GET /shells: the shells from the "+" dialog that still run, oldest first. */
export interface ShellList {
  shells: ShellInfo[]
}

/** The answer to POST /shells/:name/close: its tmux session is killed. */
export interface CloseShellResponse {
  closed: true
}

/**
 * The models that the New agent dialog offers, as `claude --model` aliases.
 * WHY aliases: each one follows the newest version of its model, so the list
 * does not go out of date with each release.
 */
export const AGENT_MODELS = ['opus', 'sonnet', 'haiku', 'fable'] as const
export type AgentModel = (typeof AGENT_MODELS)[number]

/**
 * Most characters in the first prompt of a new claude.
 * WHY: Linux refuses a command argument over 128 KB, and one character can
 * take 3 bytes. This length always fits.
 */
export const AGENT_PROMPT_MAX_CHARS = 32_000

/** POST /agents: start a new claude in the agenthive tmux server. POST /shells takes the same body, without prompt and model. */
export interface NewAgentRequest {
  /** A served profile name */
  profile: string
  /** Its working directory; a leading ~ is allowed */
  cwd: string
  /** The first pane size, in cells */
  cols?: number
  rows?: number
  /** The task: claude starts to work on it at once. Absent: claude waits for you. */
  prompt?: string
  /** Absent: the model of the profile's own settings */
  model?: AgentModel
}

/** How the dashboard continues a session that has no claude in agenthive tmux. */
export type ContinueMode = 'resume' | 'new'

/** GET .../sessions/:id/continue: where a new claude would run, and whether it can resume. */
export interface ContinueOptions {
  /** The folder of the new claude: the session's start folder, else its last folder */
  cwd: string
  /** True when `claude --resume` can continue the conversation */
  resumable: boolean
  /** Why it cannot resume (a sentence); only when resumable is false */
  reason?: string
}

/** POST .../sessions/:id/continue body. The answer is NewAgentResponse. */
export interface ContinueRequest {
  mode: ContinueMode
  /** The first pane size, in cells */
  cols?: number
  rows?: number
}

/** The answer to POST /agents and POST /shells. */
export interface NewAgentResponse {
  /** The tmux session name */
  name: string
}

/** GET /dirs?path=: the subfolders of one folder, for the New agent folder browser. */
export interface DirListing {
  /** The listed folder, absolute */
  dir: string
  /** Its parent; null at the root */
  parent: string | null
  /** The home folder, so the dialog can show paths with ~ */
  home: string
  /** Subfolder names, sorted; no files and no hidden (dot) folders */
  dirs: string[]
  /** True when the folder has more subfolders than `dirs` holds */
  truncated: boolean
}

/** POST /dirs: create one folder, for the New agent folder browser. */
export interface CreateDirRequest {
  /** The folder to create it in; a leading ~ is allowed */
  path: string
  /** The name of the new folder */
  name: string
}

/** The answer to POST /dirs. */
export interface CreateDirResponse {
  /** The name of the created folder, as the list shows it */
  name: string
}

/** GET /agents/:name: a new claude, and its session once claude reports it. */
export interface NewAgentStatus {
  /** The tmux session still runs */
  running: boolean
  /** The session id from the SessionStart hook; null before it ran */
  sessionId: string | null
  /** The session is in the DB (after the first prompt), so its session page works */
  ready: boolean
  /** The folder of the tagged pane now; absent before the hook ran or when tmux did not say */
  cwd?: string
}

/** The answer to POST /sessions/:id/end. */
export interface EndSessionResponse {
  ended: true
  /** claude did not exit after /exit and its tmux session was killed */
  forced: boolean
}

/** The answer to POST /sessions/:id/delete. */
export interface DeleteSessionResponse {
  deleted: true
  /** How many sessions went: the session and its subagents */
  sessions: number
}

/** A job key (BackgroundJob.key): a tool call id, or "loop". */
export const JOB_KEY_REGEX = /^[A-Za-z0-9_-]{1,128}$/

/** The body of POST /sessions/:id/jobs/cancel. */
export interface CancelJobRequest {
  key: string
}

/** The answer to POST /sessions/:id/jobs/cancel: the stop request is typed into the session. */
export interface CancelJobResponse {
  sent: true
}

/** A dialog signature (DialogView.signature): 16 hex digits. */
export const DIALOG_SIGNATURE_REGEX = /^[0-9a-f]{16}$/
/** A dialog option key: its number. */
export const DIALOG_KEY_REGEX = /^[0-9]{1,2}$/
/** Most characters of your own answer to a dialog. */
export const ANSWER_TEXT_MAX = 2000

/** The body of POST /sessions/:id/answer. */
export interface AnswerDialogRequest {
  /** The signature of the dialog the page showed */
  signature: string
  /** The option to pick: its number key */
  key: string
  /** Your own answer, typed after the key; only with the dialog's textKey */
  text?: string
}

/** The answer to POST /sessions/:id/answer: the key, and the text, went into the pane. */
export interface AnswerDialogResponse {
  sent: true
}

/**
 * True when a text can go into a claude pane as your own answer to a dialog.
 *
 * WHAT: one line of 1 to ANSWER_TEXT_MAX characters with no control characters.
 * WHY one line: an Enter in the text sends half the answer.
 * WHY no control characters: they are keys in claude; Esc cancels the dialog.
 *
 * @param text - The text from the request
 */
export function isAnswerText(text: unknown): text is string {
  return typeof text === 'string' && text.trim() !== '' && text.length <= ANSWER_TEXT_MAX && !/[\x00-\x1f\x7f]/.test(text)
}
