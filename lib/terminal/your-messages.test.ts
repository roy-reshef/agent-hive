// @vitest-environment jsdom
/**
 * Your message rows in the browser terminal.
 *
 * WHY: claude's theme and the terminal's colors change the background of your
 * messages. Every theme must give painted rows, and the input box, menus and
 * agent text must stay unpainted. The xterm.js tests feed the real escape
 * codes that claude sends, so a parser change shows here.
 */

import { describe, expect, it } from 'vitest'
import { Terminal } from '@xterm/xterm'
import { paintYourMessages, readRowStarts, yourMessageRows, type RowStart } from './your-messages'

const ESC = '\x1b'
const COLORS = { background: '#442f6a', foreground: '#e8e7ee' }
/** The mark of the Claude Code definition (terminal.userMark). */
const MARK = '❯'

/** A terminal that has parsed the given text. */
async function terminalWith(text: string): Promise<Terminal> {
  const term = new Terminal({ cols: 40, rows: 10, allowProposedApi: true })
  await new Promise<void>((resolve) => term.write(text, resolve))
  return term
}

/** Which rows of the terminal show your messages. */
async function messageRows(text: string): Promise<boolean[]> {
  const term = await terminalWith(text)
  const rows = yourMessageRows(readRowStarts(term.buffer.active), MARK)
  term.dispose()
  return rows
}

/** Wait until the next animation frame has run. */
function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()))
}

describe('yourMessageRows', () => {
  const row = (char: string, background: string | null): RowStart => ({ char, background })

  it('starts a message at the mark with a background', () => {
    expect(yourMessageRows([row('❯', '2:237'), row('', null)], MARK)).toEqual([true, false])
  })

  it('does not paint the mark without a background (input box, menus)', () => {
    expect(yourMessageRows([row('❯', null), row(' ', null)], MARK)).toEqual([false, false])
  })

  it('continues the message on the rows with the same background', () => {
    expect(yourMessageRows([row('❯', '1:8'), row(' ', '1:8'), row('t', '1:8'), row('●', null)], MARK)).toEqual([
      true,
      true,
      true,
      false,
    ])
  })

  it('does not paint a background row that no mark starts', () => {
    expect(yourMessageRows([row(' ', '2:237'), row('❯', '2:237'), row(' ', '1:8')], MARK)).toEqual([false, true, false])
  })

  it("uses the provider's mark, not a fixed one", () => {
    expect(yourMessageRows([row('❯', '2:237'), row('>', '1:8')], '>')).toEqual([false, true])
  })
})

describe('your message rows from claude output', () => {
  it('finds the dark theme message (256-color 237)', async () => {
    const rows = await messageRows(`${ESC}[38;5;246m${ESC}[48;5;237m❯ ${ESC}[38;5;231mhello${ESC}[39m${ESC}[49m\r\n\r\n● reply`)
    expect(rows.slice(0, 3)).toEqual([true, false, false])
  })

  it('finds the ANSI theme message (bright black)', async () => {
    const rows = await messageRows(`${ESC}[0m${ESC}[37m${ESC}[100m❯ ${ESC}[97mhello${ESC}[39m${ESC}[49m\r\n● reply`)
    expect(rows.slice(0, 2)).toEqual([true, false])
  })

  it('finds an RGB message, as in a light theme', async () => {
    const rows = await messageRows(`${ESC}[48;2;240;240;240m❯ hello${ESC}[49m\r\n● reply`)
    expect(rows.slice(0, 2)).toEqual([true, false])
  })

  it('paints the rows of a long message', async () => {
    const rows = await messageRows(`${ESC}[48;5;237m❯ line one\r\n  line two${ESC}[49m\r\n● reply`)
    expect(rows.slice(0, 3)).toEqual([true, true, false])
  })

  it('does not paint the input box or a menu', async () => {
    const rows = await messageRows(`${ESC}[38;5;246m❯ ${ESC}[39m\r\n❯ 1. Yes\r\n  2. No`)
    expect(rows.slice(0, 3)).toEqual([false, false, false])
  })
})

describe('paintYourMessages', () => {
  /** Write to the terminal and wait until the painter has run. */
  async function writeAndPaint(term: Terminal, text: string): Promise<void> {
    await new Promise<void>((resolve) => term.write(text, resolve))
    await nextFrame()
  }

  /** The rows of the active screen that have paint. */
  const painted = (term: Terminal) => term.markers.filter((marker) => !marker.isDisposed).map((marker) => marker.line)

  // tmux draws in the alternate screen, so the browser terminal always shows that one.
  it.each([
    ['normal screen', ''],
    ['alternate screen (tmux)', `${ESC}[?1049h`],
  ])('in the %s: paints a message row and removes the paint when claude redraws the row', async (_, enter) => {
    const term = await terminalWith(enter)
    const paint = paintYourMessages(term, COLORS, MARK)

    await writeAndPaint(term, `${ESC}[48;5;237m❯ hello${ESC}[49m\r\n● reply`)
    expect(painted(term)).toEqual([0])

    // claude moves to the top row, erases it and writes agent text there.
    await writeAndPaint(term, `${ESC}[H${ESC}[2K● other text`)
    expect(painted(term)).toEqual([])

    paint.dispose()
    term.dispose()
  })

  it('removes the paint of the old screen when the screen switches', async () => {
    const term = await terminalWith('')
    const paint = paintYourMessages(term, COLORS, MARK)
    await writeAndPaint(term, `${ESC}[48;5;237m❯ hello${ESC}[49m`)
    const normalMarkers = [...term.markers]
    expect(normalMarkers).toHaveLength(1)

    await writeAndPaint(term, `${ESC}[?1049h`)
    expect(normalMarkers.every((marker) => marker.isDisposed)).toBe(true)
    expect(painted(term)).toEqual([])

    paint.dispose()
    term.dispose()
  })
})
