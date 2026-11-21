/**
 * Terminal links: the Hive's Reply link must open the session page with the
 * terminal showing, and only that link may.
 */

import { describe, expect, it } from 'vitest'
import { terminalHref, wantsTerminal } from './terminal-link'

describe('terminalHref / wantsTerminal', () => {
  it('builds a link that the session page reads as "open the terminal"', () => {
    const href = terminalHref('/claude-code/sessions/abc')
    expect(href).toBe('/claude-code/sessions/abc?terminal=1')
    expect(wantsTerminal(new URL(href, 'http://x').searchParams)).toBe(true)
  })
  it('is false without the flag, with another value, or without a query', () => {
    expect(wantsTerminal(new URLSearchParams(''))).toBe(false)
    expect(wantsTerminal(new URLSearchParams('terminal=0'))).toBe(false)
    expect(wantsTerminal(null)).toBe(false)
  })
})
