/**
 * Hive types: the live agents screen.
 *
 * WHAT: the shape of GET /api/v1/live-agents, shared by ingest, the BFF and
 * the Hive page.
 * WHY one shape: the Hive only draws what this response says, so the states
 * and tool families are decided once, in ingest.
 */

import type { FactoryItemView } from './automation'

/** What a bee holds while a tool runs. Ingest maps tool names to these. */
export type ToolFamily = 'Shell' | 'Edit' | 'Read' | 'Web' | 'MCP' | 'Skill' | 'Agent' | 'Ask' | 'Other';

/** What a live session does now. */
export type LiveState = 'thinking' | 'tool' | 'waiting';

/**
 * Why a session waits for you.
 * - question: it asked you (a pending AskUserQuestion)
 * - permission: its pane shows a dialog that waits for your approval of a tool or a plan
 * - turn_done: its last record is a final reply
 * - interrupted: you stopped it
 * - new_session: it has no messages yet, such as right after /clear
 */
export type WaitingReason = 'question' | 'permission' | 'turn_done' | 'interrupted' | 'new_session';

export interface LiveTool {
  /** The tool_use id; stable, used to show each tool once. */
  id: string;
  name: string;
  family: ToolFamily;
  /** MCP server, short form (datadog, atlassian). */
  server?: string;
  /** Short input: a command, a file name, a host, a skill name. */
  input: string;
  status: 'pending' | 'success' | 'error';
  /** Timestamp of the message that called the tool. */
  at: string | null;
}

/**
 * A live subagent (worker) of a main session that is still working.
 * A worker whose last record is its final reply is done and not listed.
 */
export interface LiveWorker {
  sessionId: string;
  /** The task it got (its first prompt), shortened. */
  name: string;
  state: Exclude<LiveState, 'waiting'>;
  stateSince: string | null;
  currentTool?: LiveTool;
  recentTools: LiveTool[];
}

/** What kind of work a background job is: the tool that started it. */
export type JobKind = 'bash' | 'monitor' | 'agent' | 'cron' | 'loop';

/** One background job, cron or /loop wake-up of a live session. */
export interface BackgroundJob {
  /** Key within the session: the tool call id, or "loop". The cancel route finds the job by it. */
  key: string;
  kind: JobKind;
  /** The id that TaskStop or CronDelete takes; absent for the loop, and before the start reply */
  taskId?: string;
  /** What it does: its description, command, cron prompt or loop reason */
  label: string;
  /** When it was started or scheduled (ISO) */
  startedAt: string | null;
  /** The cron expression of a cron */
  schedule?: string;
  /** A cron that runs again after each run */
  recurring?: boolean;
  /** When it runs next (ISO): the /loop wake-up, a one-shot cron, or the next run of a recurring cron */
  nextRunAt?: string;
  /** When a cron or the /loop last ran (ISO); absent before its first run */
  lastRunAt?: string;
}

/** The agenthive tmux pane a live session runs in. */
export interface LivePane {
  /** tmux pane id, such as %3: stays the same when /clear gives a new session id */
  id: string;
  /** When its tmux session started (ISO), for a fixed order; null when unknown */
  createdAt: string | null;
}

/** One option of a dialog on a claude pane. */
export interface DialogOption {
  /** The number key that picks it, such as "1" */
  key: string;
  /** Its text, as the pane shows it; a permission option has the home folder as ~ */
  label: string;
  /** The lines under a question choice: its description */
  detail?: string;
}

/**
 * A permission prompt or a question on a claude pane, as the dashboard shows
 * and answers it. Read from the pane screen (the provider's readDialog).
 */
export interface DialogView {
  kind: 'permission' | 'question';
  /** The dialog text above its options, as the pane shows it */
  text: string;
  /** The options to show as buttons: every option of a permission prompt, the choices of a question */
  options: DialogOption[];
  /** The option that takes your own text: "Type something." of a question, "No" of a permission prompt */
  textKey?: string;
  /** False for a dialog that needs more than one key: several questions, or many choices at once */
  answerable: boolean;
  /** A hash of the dialog: the answer route types only when the pane still shows the same dialog */
  signature: string;
}

export interface LiveAgent {
  sessionId: string;
  /** Project path (the session cwd); the key for the bee's hole. */
  project: string;
  name: string;
  profile?: string;
  model?: string;
  branch?: string;
  turns: number;
  startedAt: string | null;
  updatedAt: string | null;
  state: LiveState;
  waitingReason?: WaitingReason;
  /** When the current state began, as far as the transcript tells. */
  stateSince: string | null;
  /** The tool that runs now (state 'tool'). */
  currentTool?: LiveTool;
  /** The last tool calls, oldest first. The page shows the ones it has not seen. */
  recentTools: LiveTool[];
  /** Skills loaded since the last compaction, in load order. */
  skills: string[];
  /** Workers (subagents) that still work. */
  workers: number;
  workerAgents: LiveWorker[];
  /** Input plus cache tokens of the last reply: the context size. */
  contextTokens?: number;
  /** Context window the size is measured against (200k or 1M). */
  contextWindow?: number;
  /** Time of the last compaction, or null. */
  lastCompactionAt: string | null;
  /** Output tokens written in the last minute. */
  outputTokensLastMinute: number;
  /** Background jobs that still run: Bash or Agent calls run in the background, and Monitors. */
  backgroundJobs: number;
  /** When a /loop wake-up (ScheduleWakeup) fires, or null when none is pending. */
  wakeAt: string | null;
  /** The background jobs, crons and the /loop wake-up that still run, for the Jobs tab. */
  jobs: BackgroundJob[];
  /** Its agenthive tmux pane; absent when it runs outside agenthive tmux (no terminal). */
  pane?: LivePane;
  /** The dialog its pane shows while it waits for you; absent when none can be read. */
  dialog?: DialogView;
  /**
   * While it waits: the last sentences of its last text reply in this turn,
   * as plain text. Absent while it works, or when this turn has no text.
   */
  lastReply?: string;
  /**
   * The tmux session name of a claude pane that has no transcript in the index
   * yet, such as before its first prompt. Such an agent has only its pane and
   * folder; its page is the New agent page of this name.
   */
  newAgentName?: string;
  /** The work item when this claude is the loop agent of one (software factory). */
  factory?: FactoryItemView;
}

export interface LiveAgentsResponse {
  agents: LiveAgent[];
  generatedAt: string;
}
