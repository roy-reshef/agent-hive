/**
 * Cancel a background job from the Jobs tab: ask the session's claude to stop it.
 *
 * WHAT: types one stop request into the claude pane of the session and
 * presses Enter, so you do not send it yourself. The request names the tool
 * that stops the job: TaskStop, CronDelete, or ScheduleWakeup with stop.
 * claude runs it as a prompt from you; when claude is busy, the prompt waits
 * in its queue.
 * WHY a prompt and not a kill: crons, the /loop and background agents live
 * inside the claude process, so only claude can stop them. claude also knows
 * that the stop was on purpose, so it does not start the job again.
 * WHY the checks first: keys go where the cursor is. Into a dialog they pick
 * an option, after your draft they send the draft with them, and in tmux copy
 * mode they move the copy cursor. So the request goes only into an empty
 * prompt box.
 *
 * @module ingest/terminal/job-cancel
 */

import type { BackgroundJob } from '../../types/hive.js';

const PREFIX = 'From the AgentHive Jobs tab:';

/**
 * The prompt that asks claude to stop one job, or null when the job has no id yet.
 *
 * WHY the id is safe to type: the parser takes it only from [A-Za-z0-9_-].
 *
 * @param job - The job, as listRunningJobs or loopJob gives it
 */
export function stopRequestText(job: Pick<BackgroundJob, 'kind' | 'taskId'>): string | null {
  if (job.kind === 'loop') {
    return `${PREFIX} stop the /loop. Call ScheduleWakeup with stop: true, and do not schedule another wake-up.`;
  }
  if (!job.taskId) return null;
  if (job.kind === 'cron') return `${PREFIX} delete cron job ${job.taskId} with CronDelete.`;
  const what = { bash: 'background task', monitor: 'monitor', agent: 'background agent' }[job.kind];
  return `${PREFIX} stop ${what} ${job.taskId} with TaskStop. Do not start it again.`;
}

/** What the bottom of a claude screen shows: an empty prompt box, one with text, or no prompt box. */
export type PromptBox = 'empty' | 'draft' | 'none';

/** A full-width rule: the bottom edge of claude's prompt box. */
const isRule = (line: string) => /^─{10,}$/.test(line.trimEnd());

/**
 * The top edge of claude's prompt box: a rule, which holds the session name
 * near its right end when the session has one (/rename), as "──── machosh ─".
 */
const isTopEdge = (line: string) => /^─{10,}( .+ ─+)?$/.test(line.trimEnd());

/**
 * Read the prompt box at the bottom of a claude screen.
 *
 * WHAT: the box is a top edge (a rule, with the session name in it for a
 * named session), a line that starts with "❯", more lines of a long draft,
 * and a rule. The lowest such box counts. Text after "❯" is a draft.
 * WHY "none" for a dialog: a permission or question dialog takes the place
 * of the box, and so does the "!" prompt of bash mode.
 * WHY the rule above "❯": your earlier prompts in the history also start
 * with "❯", but no rule is above them.
 * [likely] stable: this is claude's UI, not an API. When it changes, every
 * cancel is refused with a reason, and nothing is typed.
 *
 * @param screen - The pane's screen text (tmux capture-pane -p)
 */
export function promptBoxState(screen: string): PromptBox {
  const lines = screen.split('\n');
  for (let i = lines.length - 1; i > 0; i--) {
    if (!lines[i].startsWith('❯') || !isTopEdge(lines[i - 1])) continue;
    const end = lines.findIndex((line, j) => j > i && isRule(line));
    if (end === -1) return 'none';
    const text = lines.slice(i, end).join('\n').slice(1);
    return /[^\s ]/.test(text) ? 'draft' : 'empty';
  }
  return 'none';
}

/** What sendStopRequest needs; fakes in tests. */
export interface CancelDeps {
  /** tmux server name (tmux -L) */
  socket: string;
  /** Runs tmux; rejects on a non-zero exit */
  run: (file: string, args: string[]) => Promise<{ stdout: string }>;
  /** Waits ms milliseconds */
  sleep: (ms: number) => Promise<void>;
}

/**
 * Type a stop request into a claude pane and press Enter, when it is safe.
 *
 * WHAT: types nothing while the pane is in copy mode, its prompt box has a
 * draft, or it shows a dialog. The plan approval of a work item types its
 * message the same way.
 * WHY a pause before Enter: claude reads fast input as a paste, and an Enter
 * inside a paste is a new line, not a send. end.ts waits the same 200 ms.
 *
 * @param paneId - The claude pane, such as %3
 * @param text   - The prompt (stopRequestText)
 * @param deps   - tmux and a clock
 * @param again  - The action to do again after a refusal, in its reason
 * @returns sent, or the reason nothing was typed
 */
export async function sendStopRequest(
  paneId: string,
  text: string,
  deps: CancelDeps,
  again = 'cancel',
): Promise<{ sent: true } | { error: string }> {
  const tmux = (...args: string[]) => deps.run('tmux', ['-L', deps.socket, ...args]);
  try {
    const mode = (await tmux('display-message', '-p', '-t', paneId, '#{pane_in_mode}')).stdout.trim();
    if (mode === '1') return { error: `The pane is in tmux copy mode. Leave it (q), then ${again} again.` };
    const box = promptBoxState((await tmux('capture-pane', '-p', '-t', paneId)).stdout);
    if (box === 'draft') return { error: `The prompt box of this session has text. Send or clear it, then ${again} again.` };
    if (box === 'none') return { error: `The session shows a dialog, not its prompt box. Answer it, then ${again} again.` };
    await tmux('send-keys', '-t', paneId, '-l', text);
    await deps.sleep(200);
    await tmux('send-keys', '-t', paneId, 'Enter');
    return { sent: true };
  } catch {
    return { error: 'The pane of this session closed' };
  }
}
