/**
 * Terminal stream path test
 *
 * WHY: each terminal kind must open its own BFF stream. A wrong path would
 * attach the browser to another process, or to none.
 */

import { describe, expect, it } from 'vitest'
import { terminalStreamPath } from '@/components/terminal/session-terminal'

describe('terminalStreamPath', () => {
  it('gives the stream of each terminal kind', () => {
    expect(terminalStreamPath('agent', 's-1')).toBe('/sessions/s-1/terminal/stream')
    expect(terminalStreamPath('shell', 's-1')).toBe('/sessions/s-1/shell/stream')
    expect(terminalStreamPath('new', 'claude-app-ab12')).toBe('/agents/claude-app-ab12/stream')
    expect(terminalStreamPath('new-shell', 'term-app-ab12')).toBe('/shells/term-app-ab12/stream')
  })
})
