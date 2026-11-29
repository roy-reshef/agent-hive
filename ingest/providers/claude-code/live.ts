/**
 * Claude Code Live Signals
 *
 * WHAT: the Claude Code rules behind the Hive and the Jobs tab: which input
 * field summarizes a tool, when a transcript shows an exited process, the
 * context window of a model, the approval and question dialogs on a pane screen, the
 * skills a session loaded, and its background jobs, crons and /loop wake-up.
 *
 * WHY here: every rule keys on Claude Code tool names, record types or UI
 * text. The live-agents API reaches them only through IngestProvider.live.
 *
 * @module ingest/providers/claude-code/live
 */

import type Database from 'better-sqlite3';
import type { BackgroundJob } from '@/types/hive';
import type { MissionJob, MissionTimeline } from '@/types/missions';
import type { BackgroundWork, LiveSignals } from '../types';
import { nextCronMs, parseCron, type CronFields } from './cron';
import { answerFieldOpen, readDialog } from './dialog';
import { SCHEDULED_RUN_PREFIX, scheduledRunOf } from './parser';
import { readTurnSpans } from './timeline';
import { mcpServerName, toolFamily, toolInputSummary } from './tools';

/** Content prefix of the system message the parser writes for a compaction. */
const COMPACTION_PREFIX = 'Context compacted';
/** Content prefix of the system message for an interrupted request. */
const INTERRUPTED_PREFIX = '[Request interrupted';

/** The input field that best tells what a tool does, for the summary. */
export const INPUT_HINT_SQL = `CASE WHEN json_valid(tc.input_json) THEN COALESCE(
  json_extract(tc.input_json, '$.command'),
  json_extract(tc.input_json, '$.file_path'),
  json_extract(tc.input_json, '$.notebook_path'),
  json_extract(tc.input_json, '$.path'),
  json_extract(tc.input_json, '$.pattern'),
  json_extract(tc.input_json, '$.url'),
  json_extract(tc.input_json, '$.query'),
  json_extract(tc.input_json, '$.skill'),
  json_extract(tc.input_json, '$.description')
) END`;

/**
 * The "No" option of claude's tool permission dialog or plan approval dialog.
 * WHY a bare "No" too: claude 2.1.330 shows "3. No" (with "Tab to amend")
 * in place of "3. No, and tell Claude what to do differently". An
 * AskUserQuestion choice can also be "No": the route checks for a question first.
 */
const APPROVAL_OPTION = /^[\s│|]*(?:[❯›>]\s*)?\d+\.\s+(?:(?:No|Deny), and tell Claude what to do differently|No, keep planning|No\s*$)/m;
/** How many lines at the bottom of the screen hold the dialog options. */
const APPROVAL_LINES = 15;

/**
 * True when a claude pane shows a dialog that waits for your approval: a
 * tool permission or a plan.
 *
 * WHAT: the bottom lines of the screen hold the dialog's "No" option.
 * WHY the screen: the transcript shows only a tool call that has not run.
 * It does not say that claude asks you before it runs it.
 * WHY only the bottom lines: the dialog takes the place of the prompt at the
 * bottom; text above it can quote the same words.
 * [likely] stable: this is claude's UI text, not an API. When it changes, the
 * agent shows as working again, as before.
 *
 * @param screen - The pane's screen text (tmux capture-pane)
 */
export function showsApprovalDialog(screen: string): boolean {
  const lines = screen.replace(/\s+$/, '').split('\n');
  return APPROVAL_OPTION.test(lines.slice(-APPROVAL_LINES).join('\n'));
}

/**
 * The options claude adds under the choices of every AskUserQuestion dialog:
 * "Type something." and "Chat about this".
 */
const QUESTION_OPTION = /^[\s│|]*(?:[❯›>]\s*)?\d+\.\s+(?:Type something\.|Chat about this)\s*$/m;
/** How many lines at the bottom of the screen hold a question dialog: up to 4 choices of 2 lines, the added options and the footer. */
const QUESTION_LINES = 20;

/**
 * True when a claude pane shows a question (AskUserQuestion) that waits for
 * your answer.
 *
 * WHAT: the bottom lines of the screen hold one of the options claude adds
 * under the choices.
 * WHY the screen: claude writes the question to the transcript only after
 * you answer, so the transcript shows the agent as thinking while it waits.
 * [likely] stable: this is claude's UI text, not an API. When it changes, a
 * question shows as thinking again, as before.
 *
 * @param screen - The pane's screen text (tmux capture-pane)
 */
export function showsQuestionDialog(screen: string): boolean {
  const lines = screen.replace(/\s+$/, '').split('\n');
  return QUESTION_OPTION.test(lines.slice(-QUESTION_LINES).join('\n'));
}

/** Record types a running claude writes. cost-state is the one it writes as it exits. */
const ACTIVITY_TYPES = new Set(['user', 'assistant', 'system', 'progress', 'attachment', 'cost-state']);

/**
 * True when the claude process of a transcript has exited.
 *
 * WHAT: the last activity record is cost-state. claude writes it when the
 * process exits; a resume writes new records after it. Metadata records
 * (file-history-snapshot, queue-operation, ...) can follow it and do not count.
 * WHY: the exit record changes the file time, so the time rule kept a closed
 * session on the Hive for 10 more minutes.
 *
 * @param tailLines - The last lines of the transcript, oldest first; the first can be cut
 */
export function exitedFromTail(tailLines: readonly string[]): boolean {
  for (let i = tailLines.length - 1; i >= 0; i--) {
    let type: unknown;
    try {
      type = (JSON.parse(tailLines[i]) as { type?: unknown }).type;
    } catch {
      continue;
    }
    if (typeof type === 'string' && ACTIVITY_TYPES.has(type)) return type === 'cost-state';
  }
  return false;
}

/** Standard and extended context windows of Claude models. */
export const CONTEXT_WINDOW_STANDARD = 200_000;
export const CONTEXT_WINDOW_EXTENDED = 1_000_000;

/**
 * The context window a session runs with.
 *
 * WHY a guess: the transcript does not store the window. A model id with
 * "[1m]", or a context larger than 200k at any reply, means the extended
 * window; else the standard one. [likely] right for current Claude models.
 *
 * @param model          - Model id of the last reply
 * @param maxContextSeen - Largest context size over the session's replies
 */
export function contextWindowFor(model: string | undefined, maxContextSeen: number): number {
  if (model?.includes('[1m]') || maxContextSeen > CONTEXT_WINDOW_STANDARD) return CONTEXT_WINDOW_EXTENDED;
  return CONTEXT_WINDOW_STANDARD;
}

/** A background job call: a Bash or Agent call run in the background, or a Monitor. */
export interface BackgroundCall {
  /** The tool call id (toolu_...): the job's key */
  toolId: string;
  name: string;
  input: Record<string, unknown>;
  /** When it was called (ISO), null when unknown */
  at: string | null;
  /** Its result texts, oldest first: the start reply, then the task notifications */
  results: string[];
}

/** The task id in a start reply: "with ID: x" (Bash), "(task x," (Monitor). */
const TASK_ID = /(?:with ID: |\(task )([A-Za-z0-9_-]+)/;
/** The agent id in the start reply of an Agent that runs in the background. */
const AGENT_ID = /agentId: ([A-Za-z0-9_-]+)/;
/** The job id in a CronCreate reply: "Scheduled one-shot task 4ec6ea4e (...)". */
const CRON_ID = /^Scheduled\b.*?\b(?:task|job) ([A-Za-z0-9_-]+)/;
/** The first run in a CronCreate reply: "Next run: Nov 29 10:55am." */
const REPLY_NEXT_RUN = /\bNext run: ([A-Z][a-z]{2}) (\d{1,2}) (\d{1,2}):(\d{2})([ap]m)\b/;
/** The expiry in a CronCreate reply: "Auto-expires after 30 days." */
const REPLY_EXPIRY = /\bAuto-expires after (\d+) days?\b/;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 24 * 60 * 60 * 1000;
const STATUS = /<status>([^<]*)<\/status>/i;

/** Recurring crons expire this long after CronCreate when its reply does not say (older claude versions: 7 days). */
export const CRON_EXPIRY_MS = 7 * DAY_MS;
/** The longest delay claude adds to each run of a recurring cron (the CronCreate tool says 30 min). */
const CRON_DELAY_MAX_MS = 30 * 60_000;
/** The longest label a job carries; the tab cuts it with an ellipsis anyway. */
const LABEL_MAX = 200;

/**
 * True when a task notification ends its job.
 *
 * WHY Monitor differs: a Monitor sends a notification on each event while it
 * runs. Its end has a status. [guessing] event notices carry no status or
 * "running"; the one sample of an end says "completed".
 */
function endsJob(call: BackgroundCall, text: string): boolean {
  if (!text.includes('<task-notification>')) return false;
  const status = text.match(STATUS)?.[1]?.trim().toLowerCase();
  if (status) return status !== 'running';
  return call.name !== 'Monitor';
}

/** The first input field that is a non-empty string, cut to LABEL_MAX. */
function labelOf(input: Record<string, unknown>, ...fields: string[]): string {
  const value = fields.map((field) => input[field]).find((v): v is string => typeof v === 'string' && v.trim() !== '');
  return (value ?? '').trim().slice(0, LABEL_MAX);
}

/**
 * When a one-shot cron fires, or null when its expression does not pin the time.
 *
 * WHAT: the next match of "minute hour day month" after the call, in local
 * time (claude reads cron in the user's time zone; ingest runs on the same host).
 * WHY only pinned times: the CronCreate tool tells the model to pin these four
 * fields for a one-shot. Any other expression needs a full cron parser, and the
 * job then stays until CronDelete, the 7-day expiry or the session end.
 *
 * @param cron     - The 5-field cron expression
 * @param calledMs - When CronCreate ran
 */
export function oneShotFireMs(cron: string, calledMs: number): number | null {
  const fields = cron.trim().split(/\s+/);
  if (fields.length !== 5 || !fields.slice(0, 4).every((field) => /^\d+$/.test(field))) return null;
  const [minute, hour, day, month] = fields.slice(0, 4).map(Number);
  const year = new Date(calledMs).getFullYear();
  const fire = new Date(year, month - 1, day, hour, minute).getTime();
  return fire > calledMs ? fire : new Date(year + 1, month - 1, day, hour, minute).getTime();
}

/**
 * How long after CronCreate a recurring cron expires.
 *
 * WHY the reply: claude versions differ. The reply says "Auto-expires after
 * 7 days" or "after 30 days"; a fixed 7 days hid a 30-day cron on its 8th day.
 *
 * @param reply - The CronCreate reply
 */
export function cronExpiryMs(reply: string): number {
  const days = reply.match(REPLY_EXPIRY)?.[1];
  return days ? Number(days) * DAY_MS : CRON_EXPIRY_MS;
}

/**
 * The first run that a CronCreate reply gives, or null when it gives none.
 *
 * WHAT: "Next run: Nov 29 10:55am", in local time. The text has no year: it
 * is the year of the call, or the next year when that time is long before the call.
 *
 * @param reply    - The CronCreate reply
 * @param calledMs - When CronCreate ran
 */
export function replyNextRunMs(reply: string, calledMs: number): number | null {
  const match = reply.match(REPLY_NEXT_RUN);
  const month = match ? MONTHS.indexOf(match[1]) : -1;
  if (!match || month < 0) return null;
  const [, , date, hour, minute, half] = match;
  const at = (year: number) =>
    new Date(year, month, Number(date), (Number(hour) % 12) + (half === 'pm' ? 12 : 0), Number(minute)).getTime();
  const year = new Date(calledMs).getFullYear();
  return at(year) >= calledMs - DAY_MS ? at(year) : at(year + 1);
}

/**
 * The fixed delay claude adds to each run of a recurring cron.
 *
 * WHAT: the first run in the CronCreate reply minus the cron time it belongs
 * to, which is the last cron time at most CRON_DELAY_MAX_MS before it.
 * WHY: claude runs each recurring cron a fixed time late (up to half its
 * period, at most 30 min), so that crons do not all start at the same minute.
 * In the transcripts each job had the same delay on every run: "27 *\/2 * * *"
 * ran at :55 (28 min), "4,19,34,49 * * * *" at :11, :26, :41 and :56 (7 min).
 *
 * @param cron       - The parsed expression
 * @param firstRunMs - The first run in the reply
 * @returns The delay; 0 when no cron time is close enough before the first run
 */
export function cronDelayMs(cron: CronFields, firstRunMs: number): number {
  let last: number | null = null;
  for (let at = nextCronMs(cron, firstRunMs - CRON_DELAY_MAX_MS - 60_000); at !== null && at <= firstRunMs; at = nextCronMs(cron, at)) {
    last = at;
  }
  return last === null ? 0 : firstRunMs - last;
}

/**
 * When a recurring cron runs next, or null when it is not known.
 *
 * WHAT: the first cron time plus the delay (cronDelayMs) that is after now;
 * before the first run, the first run of the reply.
 * WHY the reply first: claude may skip a cron time that was close before
 * CronCreate, and the reply says which run comes first.
 * Limit: claude runs a cron only while its session is idle, so a busy
 * session runs it later than this time.
 *
 * @param schedule   - The cron expression
 * @param firstRunMs - The first run in the CronCreate reply; null when it gives none (then no delay)
 * @param nowMs      - Current time
 */
export function recurringNextRunMs(schedule: string, firstRunMs: number | null, nowMs: number): number | null {
  if (firstRunMs !== null && nowMs < firstRunMs) return firstRunMs;
  const cron = parseCron(schedule);
  if (!cron) return null;
  const delayMs = firstRunMs === null ? 0 : cronDelayMs(cron, firstRunMs);
  const at = nextCronMs(cron, nowMs - delayMs);
  return at === null ? null : at + delayMs;
}

/**
 * The job a call started, without its end rules; null for a call that is no job.
 *
 * WHY Agent checks its reply: an Agent runs in the background with
 * run_in_background, and also by itself (the reply says "Async agent
 * launched"). In the transcripts 23 of 80 background agents had no flag.
 * WHY a call whose reply has no id is no job: the job did not start. The
 * call was refused (permission denied, a hook, an interrupt) or has no reply
 * yet, and a CronCreate without an id failed and scheduled nothing. No end
 * notice comes for such a call and TaskStop cannot name it, so it would stay
 * in the list until the claude process ends. Every started job's reply has
 * its id (137 of 137 Bash and Monitor jobs, 98 of 98 background agents in
 * the transcripts).
 */
function jobOf(call: BackgroundCall): BackgroundJob | null {
  const reply = call.results[0] ?? '';
  const base = { key: call.toolId, startedAt: call.at };
  if (call.name === 'Bash' || call.name === 'Monitor') {
    const taskId = reply.match(TASK_ID)?.[1];
    if (!taskId) return null;
    const kind = call.name === 'Bash' ? 'bash' as const : 'monitor' as const;
    return { ...base, kind, taskId, label: labelOf(call.input, 'description', 'command') };
  }
  if (call.name === 'Agent') {
    if (call.input.run_in_background !== true && !reply.includes('Async agent launched')) return null;
    const taskId = reply.match(AGENT_ID)?.[1];
    if (!taskId) return null;
    return { ...base, kind: 'agent', taskId, label: labelOf(call.input, 'description', 'name') };
  }
  if (call.name === 'CronCreate') {
    const taskId = reply.match(CRON_ID)?.[1];
    if (!taskId) return null;
    const schedule = typeof call.input.cron === 'string' ? call.input.cron : '';
    const recurring = call.input.recurring !== false;
    const fireMs = !recurring && call.at ? oneShotFireMs(schedule, Date.parse(call.at)) : null;
    return {
      ...base, kind: 'cron', taskId, label: labelOf(call.input, 'prompt'), schedule, recurring,
      ...(fireMs !== null ? { nextRunAt: new Date(fireMs).toISOString() } : {}),
    };
  }
  return null;
}

/**
 * The background jobs and crons of a session that still run.
 *
 * Rules: a job ends with a task notification that ends it (see endsJob), with
 * a TaskStop of its task id (TaskStop writes no notification), or, for a
 * Monitor that is not persistent, at its timeout_ms. A cron ends with a
 * CronDelete of its id; a recurring one at the expiry of its reply
 * (cronExpiryMs); a one-shot one after it fires (nextRunAt plus
 * WAKE_GRACE_MS). A recurring cron gets its next run (recurringNextRunMs).
 * A job called before the claude process started died with an earlier
 * process (claude --resume).
 *
 * WHY TaskStop: in the transcripts, 18 of 25 jobs with no end notification
 * were stopped with TaskStop, so without that rule they would stay forever.
 *
 * @param calls          - The session's Bash, Monitor, Agent and CronCreate calls
 * @param stoppedTaskIds - Task ids of its TaskStop calls
 * @param deletedCronIds - Job ids of its CronDelete calls
 * @param nowMs          - Current time
 * @param processStartMs - When its claude process started (pane start), if known
 * @returns The jobs, in call order
 */
export function listRunningJobs(
  calls: readonly BackgroundCall[],
  stoppedTaskIds: ReadonlySet<string>,
  deletedCronIds: ReadonlySet<string>,
  nowMs: number,
  processStartMs?: number,
): BackgroundJob[] {
  return calls.flatMap((call) => {
    const job = jobOf(call);
    if (!job) return [];
    const startMs = call.at ? Date.parse(call.at) : NaN;
    if (processStartMs && !(startMs >= processStartMs)) return [];
    if (call.results.some((text) => endsJob(call, text))) return [];
    if (job.kind === 'cron') {
      if (deletedCronIds.has(job.taskId ?? '')) return [];
      const reply = call.results[0] ?? '';
      if (job.recurring && nowMs > startMs + cronExpiryMs(reply)) return [];
      if (job.nextRunAt && nowMs > Date.parse(job.nextRunAt) + WAKE_GRACE_MS) return [];
      if (!job.recurring) return [job];
      const nextMs = recurringNextRunMs(job.schedule ?? '', call.at ? replyNextRunMs(reply, startMs) : null, nowMs);
      return [nextMs === null ? job : { ...job, nextRunAt: new Date(nextMs).toISOString() }];
    }
    if (job.taskId && stoppedTaskIds.has(job.taskId)) return [];
    const timeoutMs = call.name === 'Monitor' && call.input.persistent !== true ? call.input.timeout_ms : undefined;
    if (typeof timeoutMs === 'number' && nowMs > startMs + timeoutMs) return [];
    return [job];
  });
}

/**
 * How many background jobs of a session still run: Bash, Monitor and Agent
 * jobs of listRunningJobs; crons do not count.
 *
 * WHY: the sidebar shows an orange ring while a finished turn still has work
 * going on. WHY crons do not count: a recurring cron lives up to 7 days, and
 * the ring would then never go away.
 *
 * @param calls          - The session's background job calls
 * @param stoppedTaskIds - Task ids of its TaskStop calls
 * @param nowMs          - Current time
 * @param processStartMs - When its claude process started (pane start), if known
 */
export function runningBackgroundJobs(
  calls: readonly BackgroundCall[],
  stoppedTaskIds: ReadonlySet<string>,
  nowMs: number,
  processStartMs?: number,
): number {
  return listRunningJobs(calls, stoppedTaskIds, new Set(), nowMs, processStartMs)
    .filter((job) => job.kind !== 'cron').length;
}

/**
 * The pending /loop wake-up as a job row.
 *
 * @param input  - Input of the newest ScheduleWakeup call
 * @param at     - When that call was made (ISO)
 * @param wakeAt - When it fires (pendingWakeAt)
 */
export function loopJob(input: Record<string, unknown>, at: string | null, wakeAt: string): BackgroundJob {
  return { key: 'loop', kind: 'loop', label: labelOf(input, 'reason', 'prompt') || '/loop', startedAt: at, nextRunAt: wakeAt };
}

/** How late a wake-up may land before it counts as gone. */
export const WAKE_GRACE_MS = 60_000;

/**
 * When the session's /loop wake-up fires, or null when none is pending.
 *
 * WHY: a /loop session ends its turn with a ScheduleWakeup call; it is not
 * idle, it comes back by itself. The delay is clamped to 60..3600 s, as the
 * tool does.
 *
 * @param input          - Input of its newest ScheduleWakeup call
 * @param at             - When that call was made (ISO)
 * @param nowMs          - Current time
 * @param processStartMs - When its claude process started (pane start), if known
 */
export function pendingWakeAt(
  input: Record<string, unknown>,
  at: string | null,
  nowMs: number,
  processStartMs?: number,
): string | null {
  if (!at || input.stop === true || typeof input.delaySeconds !== 'number') return null;
  const calledMs = Date.parse(at);
  if (Number.isNaN(calledMs) || (processStartMs && calledMs < processStartMs)) return null;
  const wakeMs = calledMs + Math.min(3600, Math.max(60, input.delaySeconds)) * 1000;
  return wakeMs + WAKE_GRACE_MS > nowMs ? new Date(wakeMs).toISOString() : null;
}

/** One run of a cron or a /loop task, from the system message the parser writes for it. */
export interface ScheduledRun {
  taskId: string;
  /** A /loop task */
  loop: boolean;
  /** When it ran (ISO) */
  at: string;
}

/**
 * The jobs, each cron and the /loop with the time it last ran.
 *
 * Rules: a cron takes its newest run with the same task id. The /loop takes
 * the newest /loop run that is not of one of these crons (a /loop with an
 * interval runs as a cron). Bash, Monitor and Agent jobs run once: no last run.
 * WHY: the Jobs tab shows that a cron or the /loop really runs, not only when
 * it should. claude runs it late when the session is busy.
 *
 * @param jobs - The running jobs of a session
 * @param runs - Its scheduled runs, oldest first
 */
export function withLastRuns(jobs: readonly BackgroundJob[], runs: readonly ScheduledRun[]): BackgroundJob[] {
  const cronIds = new Set(jobs.flatMap((job) => (job.kind === 'cron' && job.taskId ? [job.taskId] : [])));
  const newest = (match: (run: ScheduledRun) => boolean) =>
    runs.reduce<string | undefined>((last, run) => (match(run) ? run.at : last), undefined);
  return jobs.map((job) => {
    const at = job.kind === 'cron' ? newest((run) => run.taskId === job.taskId)
      : job.kind === 'loop' ? newest((run) => run.loop && !cronIds.has(run.taskId))
      : undefined;
    return at ? { ...job, lastRunAt: at } : job;
  });
}

/** Parse a stored input_json; {} when it is not an object. */
function inputOf(json: string | null): Record<string, unknown> {
  try {
    const value: unknown = json ? JSON.parse(json) : {};
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

/**
 * Read the work a session has going on without you: background jobs and
 * crons that still run, and a pending /loop wake-up. Rules: listRunningJobs,
 * runningBackgroundJobs and pendingWakeAt; the last run of each cron and the
 * /loop: withLastRuns.
 *
 * WHY every Agent call: an Agent can run in the background without the
 * run_in_background flag; listRunningJobs reads its reply to tell.
 *
 * @param db             - Open DB
 * @param sessionId      - The session
 * @param nowMs          - Current time
 * @param processStartMs - When its claude process started (pane start), if known
 * @returns The count for the sidebar ring, the wake-up time, and the job list
 *          (the wake-up as a "loop" job at the end)
 */
function readBackground(db: Database.Database, sessionId: string, nowMs: number, processStartMs?: number): BackgroundWork {
  // substr: the status and the task id are at the start of each result.
  const calls = (db.prepare(`
    SELECT tc.tool_id, tc.name, tc.input_json, m.timestamp AS at,
      (SELECT json_group_array(r.content) FROM (
        SELECT substr(content, 1, 600) AS content FROM tool_result_events WHERE tool_call_id = tc.id ORDER BY id
      ) r) AS results
    FROM tool_calls tc
    LEFT JOIN messages m ON m.session_id = tc.session_id AND m.ordinal = tc.message_ordinal
    WHERE tc.session_id = ? AND json_valid(tc.input_json) AND (
      tc.name IN ('Monitor', 'Agent', 'CronCreate')
      OR (tc.name = 'Bash' AND json_extract(tc.input_json, '$.run_in_background') = 1)
    )
    ORDER BY tc.id
  `).all(sessionId) as Array<{ tool_id: string; name: string; input_json: string; at: string | null; results: string }>)
    .map((row): BackgroundCall => ({
      toolId: row.tool_id,
      name: row.name,
      input: inputOf(row.input_json),
      at: row.at,
      results: JSON.parse(row.results) as string[],
    }));

  /** The values of one input field over the session's calls of one tool. */
  const idsOf = (tool: string, field: string) => new Set((db.prepare(`
    SELECT json_extract(input_json, '$.' || ?) AS id FROM tool_calls
    WHERE session_id = ? AND name = ? AND json_valid(input_json)
  `).all(field, sessionId, tool) as Array<{ id: unknown }>).map((row) => String(row.id)));
  const stopped = idsOf('TaskStop', 'task_id');

  const wake = db.prepare(`
    SELECT tc.input_json, m.timestamp AS at FROM tool_calls tc
    LEFT JOIN messages m ON m.session_id = tc.session_id AND m.ordinal = tc.message_ordinal
    WHERE tc.session_id = ? AND tc.name = 'ScheduleWakeup'
    ORDER BY tc.id DESC LIMIT 1
  `).get(sessionId) as { input_json: string; at: string | null } | undefined;
  const wakeInput = inputOf(wake?.input_json ?? null);
  const wakeAt = wake ? pendingWakeAt(wakeInput, wake.at, nowMs, processStartMs) : null;

  const jobs = listRunningJobs(calls, stopped, idsOf('CronDelete', 'id'), nowMs, processStartMs);
  if (wake && wakeAt) jobs.push(loopJob(wakeInput, wake.at, wakeAt));

  const runs = (db.prepare(`
    SELECT content, timestamp AS at FROM messages
    WHERE session_id = ? AND role = 'system' AND timestamp IS NOT NULL AND content LIKE ? || '%'
    ORDER BY ordinal
  `).all(sessionId, SCHEDULED_RUN_PREFIX) as Array<{ content: string; at: string }>)
    .flatMap((row): ScheduledRun[] => {
      const run = scheduledRunOf(row.content);
      return run ? [{ ...run, at: row.at }] : [];
    });

  return {
    backgroundJobs: runningBackgroundJobs(calls, stopped, nowMs, processStartMs),
    wakeAt,
    jobs: withLastRuns(jobs, runs),
  };
}

/** A background call with the time of each result, for the timeline. */
export interface TimedBackgroundCall extends BackgroundCall {
  /** The time of each result, in the order of results */
  resultTimes: Array<string | null>;
}

/**
 * The background jobs on the Missions timeline: when each started and ended.
 *
 * Rules: the end is the task notice that ends the job (endsJob), else its
 * TaskStop, else the timeout of a Monitor that is not persistent once that
 * time passed, else null: it still runs, or it died with its claude process.
 * A job that ended before sinceMs is left out.
 * WHY no crons: each run of a cron is a turn, and the turns show already.
 *
 * @param calls     - Bash, Monitor and Agent calls with their result times
 * @param stopTimes - When each task id got a TaskStop
 * @param sinceMs   - The start of the time span
 * @param nowMs     - Current time
 */
export function jobSpans(
  calls: readonly TimedBackgroundCall[],
  stopTimes: ReadonlyMap<string, string>,
  sinceMs: number,
  nowMs: number,
): MissionJob[] {
  return calls.flatMap((call): MissionJob[] => {
    const job = jobOf(call);
    if (!job || job.kind === 'cron' || job.kind === 'loop' || !call.at) return [];
    const ending = call.results.findIndex((text) => endsJob(call, text));
    const timeoutMs = call.name === 'Monitor' && call.input.persistent !== true && typeof call.input.timeout_ms === 'number'
      ? Date.parse(call.at) + call.input.timeout_ms
      : null;
    const end = ending >= 0 ? call.resultTimes[ending] ?? null
      : (job.taskId ? stopTimes.get(job.taskId) : undefined)
        ?? (timeoutMs !== null && timeoutMs < nowMs ? new Date(timeoutMs).toISOString() : null);
    if (end !== null && Date.parse(end) < sinceMs) return [];
    return [{ key: job.key, kind: job.kind, label: job.label, start: call.at, end }];
  });
}

/**
 * The turns and background jobs of some sessions since sinceMs (see
 * readTurnSpans and jobSpans), oldest first.
 *
 * @param db         - Open DB
 * @param sessionIds - The sessions
 * @param sinceMs    - The start of the time span
 * @param nowMs      - Current time
 */
function readTimeline(db: Database.Database, sessionIds: readonly string[], sinceMs: number, nowMs: number): MissionTimeline {
  if (sessionIds.length === 0) return { turns: [], jobs: [] };
  const marks = sessionIds.map(() => '?').join(', ');
  // substr: the status and the task id are at the start of each result.
  const calls = (db.prepare(`
    SELECT tc.tool_id, tc.name, tc.input_json, m.timestamp AS at,
      (SELECT json_group_array(json_array(r.content, r.timestamp)) FROM (
        SELECT substr(content, 1, 600) AS content, timestamp FROM tool_result_events WHERE tool_call_id = tc.id ORDER BY id
      ) r) AS results
    FROM tool_calls tc
    LEFT JOIN messages m ON m.session_id = tc.session_id AND m.ordinal = tc.message_ordinal
    WHERE tc.session_id IN (${marks}) AND json_valid(tc.input_json) AND (
      tc.name IN ('Monitor', 'Agent')
      OR (tc.name = 'Bash' AND json_extract(tc.input_json, '$.run_in_background') = 1)
    )
    ORDER BY m.timestamp, tc.id
  `).all(...sessionIds) as Array<{ tool_id: string; name: string; input_json: string; at: string | null; results: string }>)
    .map((row): TimedBackgroundCall => {
      const results = JSON.parse(row.results) as Array<[string, string | null]>;
      return {
        toolId: row.tool_id,
        name: row.name,
        input: inputOf(row.input_json),
        at: row.at,
        results: results.map(([text]) => text),
        resultTimes: results.map(([, at]) => at),
      };
    });
  const stops = db.prepare(`
    SELECT json_extract(tc.input_json, '$.task_id') AS id, m.timestamp AS at FROM tool_calls tc
    JOIN messages m ON m.session_id = tc.session_id AND m.ordinal = tc.message_ordinal
    WHERE tc.session_id IN (${marks}) AND tc.name = 'TaskStop' AND json_valid(tc.input_json) AND m.timestamp IS NOT NULL
  `).all(...sessionIds) as Array<{ id: unknown; at: string }>;
  return {
    turns: readTurnSpans(db, sessionIds, sinceMs),
    jobs: jobSpans(calls, new Map(stops.map((stop) => [String(stop.id), stop.at])), sinceMs, nowMs),
  };
}

/**
 * Skills loaded since the last compaction (a compaction drops their text).
 *
 * @param db        - Open DB
 * @param sessionId - The session
 */
function loadedSkills(db: Database.Database, sessionId: string): string[] {
  return (db.prepare(`
    SELECT DISTINCT json_extract(input_json, '$.skill') AS skill
    FROM tool_calls
    WHERE session_id = ? AND name = 'Skill' AND status != 'error' AND json_valid(input_json)
      AND message_ordinal > (
        SELECT COALESCE(MAX(ordinal), -1) FROM messages
        WHERE session_id = ? AND role = 'system' AND content LIKE ? || '%'
      )
    ORDER BY id
  `).all(sessionId, sessionId, COMPACTION_PREFIX) as Array<{ skill: unknown }>)
    .map((r) => (typeof r.skill === 'string' ? r.skill : ''))
    .filter(Boolean);
}

/** The Claude Code rules as the live-agents API calls them. */
export const claudeLiveSignals: LiveSignals = {
  inputHintSql: INPUT_HINT_SQL,
  describeTool: (toolName, hint) => ({
    family: toolFamily(toolName),
    server: mcpServerName(toolName),
    input: toolInputSummary(toolName, hint),
  }),
  systemMarkers: { compaction: COMPACTION_PREFIX, interrupted: INTERRUPTED_PREFIX },
  exitedFromTail,
  contextWindowFor,
  showsApprovalDialog,
  showsQuestionDialog,
  readDialog,
  answerFieldOpen,
  loadedSkills,
  readBackground,
  readTimeline,
};
