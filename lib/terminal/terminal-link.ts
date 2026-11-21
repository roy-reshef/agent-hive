/**
 * Links that open a session page with the live terminal showing.
 *
 * WHAT: the Hive card's Terminal button links to the session page with a query
 * flag; the session page reads the flag and opens the terminal at once.
 * WHY a query flag: the terminal state lives in the session page; a flag in
 * the link is the one input another page can give it.
 */

/** The query flag. */
export const OPEN_TERMINAL_PARAM = 'terminal'

/**
 * The session page link that opens the live terminal.
 *
 * @param sessionHref - The session page path, without a query
 */
export function terminalHref(sessionHref: string): string {
  return `${sessionHref}?${OPEN_TERMINAL_PARAM}=1`
}

/**
 * Whether the page was opened to show the live terminal.
 *
 * @param params - The page query, null when unknown
 */
export function wantsTerminal(params: Pick<URLSearchParams, 'get'> | null): boolean {
  return params?.get(OPEN_TERMINAL_PARAM) === '1'
}
