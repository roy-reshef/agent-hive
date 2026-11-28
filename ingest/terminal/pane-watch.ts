/**
 * Pane watch: tells the pages when a claude pane starts, ends, changes
 * session, or shows or closes a dialog.
 *
 * WHAT: reads the tagged panes of the agenthive tmux server, and the dialog
 * on each, every PANE_WATCH_MS. It calls onChange when the set of panes, the
 * session id of one, or the dialog on one is not the same as at the last read.
 * Ingest then sends the SSE event panes_changed, and the pages read the live
 * agents again.
 * WHY: a claude with no prompt writes no transcript, and neither does a
 * permission prompt or a question. So no sync event tells the pages that a
 * claude started or ended, or that it waits for you. Without this, its left
 * bar icon, and a dialog you can answer, showed only at the next 30 s poll.
 * One `tmux list-panes` and one screen read per claude pane every 2 s are
 * cheap; the live agents read (100 to 500 ms) runs only after a change.
 *
 * @module ingest/terminal/pane-watch
 */

import type { SessionPane } from './tmux.js';

/** How often ingest reads the tagged panes. */
export const PANE_WATCH_MS = 2_000;

/**
 * The pane set as one string: it changes when a pane starts or ends, and when
 * a pane gets another session id (/clear, /resume).
 *
 * @param panes - session id -> pane, from listSessionPanes
 */
export function paneSetKey(panes: ReadonlyMap<string, SessionPane>): string {
  return [...panes].map(([sessionId, pane]) => `${pane.paneId}=${sessionId}`).sort().join(' ');
}

/**
 * The panes and their dialogs as one string: paneSetKey, plus the dialog
 * signature of each pane that shows one.
 *
 * @param listPanes - Reads the tagged panes; empty when tmux does not run
 * @param dialogOf  - The signature of the dialog on a pane, or null when it shows none
 */
export async function paneStateKey(
  listPanes: () => Promise<ReadonlyMap<string, SessionPane>>,
  dialogOf: (sessionId: string, paneId: string) => Promise<string | null>,
): Promise<string> {
  const panes = await listPanes();
  const dialogs = await Promise.all([...panes].map(async ([sessionId, pane]) => {
    const signature = await dialogOf(sessionId, pane.paneId);
    return signature ? `${pane.paneId}?${signature}` : '';
  }));
  return [paneSetKey(panes), ...dialogs.filter(Boolean).sort()].join(' ');
}

/**
 * Start the watch. The first read only sets the start state: a page that
 * opens later reads the live agents itself.
 *
 * @param readKey    - Reads the state as one string (paneStateKey)
 * @param onChange   - Called after a read that differs from the one before
 * @param intervalMs - Time from one read to the next
 * @returns stop: ends the watch
 */
export function watchPanes(
  readKey: () => Promise<string>,
  onChange: () => void,
  intervalMs: number = PANE_WATCH_MS,
): () => void {
  let last: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const read = async () => {
    const key = await readKey();
    if (stopped) return;
    if (last !== null && key !== last) onChange();
    last = key;
    timer = setTimeout(() => void read(), intervalMs);
    // The watch alone does not keep ingest running.
    timer.unref?.();
  };
  void read();

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
