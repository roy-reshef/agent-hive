/**
 * Terminal visibility: after /clear the session id loses its pane while the
 * attached terminal still works. The page must keep it, not drop to read-only.
 */

import { describe, expect, it } from 'vitest'
import { terminalShown } from './terminal-view'

describe('terminalShown', () => {
  it('opens only when the session has a pane', () => {
    expect(terminalShown(false, true, true)).toBe(true)
    expect(terminalShown(false, true, false)).toBe(false)
    expect(terminalShown(false, true, undefined)).toBe(false)
  })
  it('stays open when the session id loses its pane (/clear)', () => {
    expect(terminalShown(true, true, false)).toBe(true)
    expect(terminalShown(true, true, undefined)).toBe(true)
  })
  it('closes when the user closes it', () => {
    expect(terminalShown(true, false, true)).toBe(false)
    expect(terminalShown(true, false, false)).toBe(false)
  })
})
