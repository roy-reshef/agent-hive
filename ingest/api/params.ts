/**
 * API Query Parameters
 *
 * WHAT: the validators and parsers that ingest routes share for session ids,
 * pagination and clamped limits.
 *
 * WHY one module: each route had its own copy of the same regex and the same
 * limit/offset checks. One copy keeps every route's rules the same.
 *
 * @module ingest/api/params
 */

/** Session ids: letters, digits and `:-_.`, 1 to 256 characters. */
const SESSION_ID_RE = /^[a-zA-Z0-9:\-_.]{1,256}$/;

/** Upper bound of a page; WHY: stops one request from reading the whole DB. */
export const MAX_PAGE_LIMIT = 1000;

/**
 * True when a session id has a valid format.
 *
 * @param sessionId - The id from the URL
 */
export function isValidSessionId(sessionId: string): boolean {
  return SESSION_ID_RE.test(sessionId);
}

/** A parsed page, or the 400 error text for a bad value. */
export type Pagination = { limit: number; offset: number } | { error: string };

/**
 * Parse `limit` and `offset` of a paged route.
 *
 * WHAT: missing values take the defaults; a value that is not a
 * non-negative integer is an error; `limit` is capped at MAX_PAGE_LIMIT.
 *
 * @param rawLimit     - The `limit` query value
 * @param rawOffset    - The `offset` query value
 * @param defaultLimit - The limit when none is given
 */
export function parsePagination(
  rawLimit: string | undefined,
  rawOffset: string | undefined,
  defaultLimit: number
): Pagination {
  const limit = parseInt(rawLimit || String(defaultLimit), 10);
  const offset = parseInt(rawOffset || '0', 10);
  if (isNaN(limit) || limit < 0) return { error: 'Invalid limit parameter, must be non-negative integer' };
  if (isNaN(offset) || offset < 0) return { error: 'Invalid offset parameter, must be non-negative integer' };
  return { limit: Math.min(limit, MAX_PAGE_LIMIT), offset };
}

/**
 * Parse a `limit` that is clamped instead of rejected.
 *
 * WHAT: a missing or non-numeric value takes the fallback; the result is
 * between 1 and `max`. WHY: the overview tables always show some rows.
 *
 * @param rawLimit - The `limit` query value
 * @param fallback - The limit when none (or no number) is given
 * @param max      - The largest allowed limit
 */
export function clampLimit(rawLimit: string | undefined, fallback: number, max: number): number {
  const limit = parseInt(rawLimit || String(fallback), 10);
  return Math.min(Math.max(isNaN(limit) ? fallback : limit, 1), max);
}
