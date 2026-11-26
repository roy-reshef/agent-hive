/**
 * Pane watch: tells the pages when a claude pane starts, ends or changes session.
 *
 * WHAT: reads the tagged panes of the agenthive tmux server every
 * PANE_WATCH_MS, and calls onChange when the set of panes, or the session id
 * of one, is not the same as at the last read. Ingest then sends the SSE event
 * panes_changed, and the pages read the live agents again.
 * WHY: a claude with no prompt writes no transcript, so no sync event tells the
 * pages that it started or ended. Without this, its left bar icon came and went
 * only at the next 30 s poll. One `tmux list-panes` every 2 s is cheap; the
 * live agents read (100 to 500 ms) runs only after a change.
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
 * Start the watch. The first read only sets the start state: a page that
 * opens later reads the live agents itself.
 *
 * @param listPanes  - Reads the tagged panes; empty when tmux does not run
 * @param onChange   - Called after a read that differs from the one before
 * @param intervalMs - Time from one read to the next
 * @returns stop: ends the watch
 */
export function watchPanes(
  listPanes: () => Promise<ReadonlyMap<string, SessionPane>>,
  onChange: () => void,
  intervalMs: number = PANE_WATCH_MS,
): () => void {
  let last: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const read = async () => {
    const key = paneSetKey(await listPanes());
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
