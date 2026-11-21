/**
 * Formatters of the session replay: the thread header, the turn cards and the
 * inspector show times, durations and token counts the same way.
 */

import type { TraceTurn } from '@/types/trace'
import { formatTokens, type TokenFormat } from '@/lib/format'

/** The replay's token rounding: 1 decimal for M and B, and a lower-case k. */
const TURN_TOKENS: TokenFormat = { bigDecimals: 1, thousand: 'k' }

/**
 * Short token count of the replay: 950, 309.4k, 1.4M, 1.8B (billions: the
 * cache reads of a long session).
 *
 * @param n - Token count
 */
export function formatTurnTokens(n: number): string {
  return formatTokens(n, TURN_TOKENS)
}

/** Local date and time of a turn, as 2026/05/07 14:03:09; a dash when unknown. */
export function formatTime(dateStr: string | null): string {
  if (!dateStr) return '\u2014'
  const d = new Date(dateStr)
  const y = d.getFullYear()
  const mo = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  const time = d.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
  return `${y}/${mo}/${day} ${time}`
}

/** Duration of a turn: 850ms, 12.3s; a dash when unknown. */
export function formatTurnDuration(ms: number | null): string {
  if (ms == null) return '\u2014'
  if (ms < 1000) return `${ms}ms`
  return `${(ms / 1000).toFixed(1)}s`
}

/** The first model an assistant message names, for a session that records none. */
export function extractModel(turns: TraceTurn[]): string | null {
  for (const turn of turns) {
    for (const msg of turn.assistantMessages) {
      if (msg.model) return msg.model
    }
  }
  return null
}
