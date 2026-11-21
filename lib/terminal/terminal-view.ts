/**
 * When the session page shows the live terminal.
 */

/**
 * Whether the session page shows the live terminal in this render.
 *
 * WHAT: the terminal opens only when this session has a tmux pane. Once it
 * shows, it stays until the user closes it.
 * WHY stay: the browser's tmux client is attached to the tmux session, not
 * to the session id. /clear gives the same claude a new session id, so this
 * page's id loses its pane while the terminal still works. Closing it then
 * would take the input away in the middle of the work.
 *
 * @param shown     - Whether it showed in the last render
 * @param open      - Whether the user wants it open
 * @param available - Whether this session has a pane now; undefined until known
 */
export function terminalShown(shown: boolean, open: boolean, available: boolean | undefined): boolean {
  if (!open) return false
  return available === true || shown
}
