/**
 * Terminal control settings and the token check.
 *
 * WHAT: terminal control is on only when `agenthive serve` passed a control
 * token (AGENTHIVE_CONTROL_TOKEN). Each terminal request must carry it in the
 * CONTROL_TOKEN_HEADER header. The dashboard server adds it; the browser
 * never sees it.
 *
 * WHY: terminal control types into running agents. Ingest listens on a local
 * port that any web page or local process can call. The token limits control
 * to the dashboard that started with it. `pnpm dev` sets no token, so it stays
 * read-only.
 *
 * @module ingest/terminal/control
 */

import { timingSafeEqual } from 'crypto';

export { CONTROL_TOKEN_HEADER } from '../../types/terminal.js';

/** Shortest token that counts: `agenthive serve` makes 32 hex characters. */
const MIN_TOKEN_LENGTH = 16;

/** The tmux server name (tmux -L) that `agenthive claude` uses. */
const DEFAULT_TMUX_SOCKET = 'agenthive';

/**
 * The control token, or null when terminal control is off.
 *
 * @param env - Process environment (tests pass their own)
 */
export function controlTokenFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const token = env.AGENTHIVE_CONTROL_TOKEN?.trim() ?? '';
  return token.length >= MIN_TOKEN_LENGTH ? token : null;
}

/**
 * The tmux server name. Only [A-Za-z0-9_-], because it becomes a socket file name.
 *
 * @param env - Process environment (tests pass their own)
 */
export function tmuxSocketFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const name = env.AGENTHIVE_TMUX_SOCKET?.trim() ?? '';
  return /^[A-Za-z0-9_-]{1,64}$/.test(name) ? name : DEFAULT_TMUX_SOCKET;
}

/**
 * True when the given token equals the expected one.
 *
 * WHY timingSafeEqual: a plain comparison stops at the first wrong character,
 * so its timing can leak the token one character at a time.
 *
 * @param expected - The control token of this ingest run
 * @param given    - The header value of the request, if any
 */
export function tokenMatches(expected: string, given: string | undefined): boolean {
  if (!given) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}
