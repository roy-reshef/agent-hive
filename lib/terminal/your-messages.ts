/**
 * Your messages in the browser terminal.
 *
 * WHAT: finds the terminal rows that show your messages and paints them in
 * the accent color, as the replay shows your turns.
 * WHY by shape, not by color: the background claude gives your messages
 * depends on its theme and on the colors the terminal has (256-color grey
 * 237, ANSI bright black, RGB, light grey in the light themes). In every
 * theme the row starts with the mark and has a background.
 */

import type { IBuffer, IBufferCell, IDisposable, IMarker, Terminal } from '@xterm/xterm'

/** The first cell of a terminal row: all that the check reads. */
export interface RowStart {
  /** The character in the cell; '' when the cell is empty */
  char: string
  /** The background of the cell as "<mode>:<color>"; null for the terminal's default background */
  background: string | null
}

/** The colors of your message rows, as #rrggbb: xterm.js decorations take no other format. */
export interface YourMessageColors {
  background: string
  foreground: string
}

/**
 * Which rows show your messages.
 *
 * WHAT: a row that starts with the mark and has a background starts a
 * message. The rows right after it with the same background continue it
 * (a long or multi-line message).
 * WHY the background: the input box and the menus also start with the mark,
 * but claude gives them no background.
 *
 * @param rows - The first cell of each row, top to bottom
 * @param mark - The mark the agent puts before your messages (the definition's terminal.userMark)
 * @returns For each row, whether it shows your message
 */
export function yourMessageRows(rows: readonly RowStart[], mark: string): boolean[] {
  let message: string | null = null
  return rows.map((row) => {
    if (row.background !== null && row.char === mark) message = row.background
    else if (row.background !== message) message = null
    return message !== null
  })
}

/**
 * The first cell of every row of a terminal buffer, scrollback included.
 *
 * @param buffer - An xterm.js buffer
 */
export function readRowStarts(buffer: IBuffer): RowStart[] {
  const rows: RowStart[] = []
  let cell: IBufferCell | undefined
  for (let y = 0; y < buffer.length; y++) {
    cell = buffer.getLine(y)?.getCell(0, cell)
    rows.push({
      char: cell?.getChars() ?? '',
      background: !cell || cell.isBgDefault() ? null : `${cell.getBgColorMode()}:${cell.getBgColor()}`,
    })
  }
  return rows
}

/**
 * Paint your message rows of a terminal, and keep them right as it changes.
 *
 * WHAT: after each write it checks every row, adds a full-width decoration
 * to each new message row, and removes the decoration of a row that claude
 * redrew with other content. A resize, or a switch between the normal and
 * the alternate screen, paints again from scratch.
 * WHY every write: tmux draws in the alternate screen, which has no
 * scrollback, and redraws its rows as claude works or you scroll.
 * WHY the text color too: in the light themes claude writes your message in
 * dark text, which the purple would hide.
 *
 * @param term   - The terminal (it must show claude, not a shell: a shell prompt can also start with the mark)
 * @param colors - The colors of the rows
 * @param mark   - The mark the agent puts before your messages (the definition's terminal.userMark)
 * @returns Stops the painting and removes the paint
 */
export function paintYourMessages(term: Terminal, colors: YourMessageColors, mark: string): IDisposable {
  // A disposed marker also disposes its decoration.
  let markers: IMarker[] = []
  let frame = 0

  const clear = () => {
    markers.forEach((marker) => marker.dispose())
    markers = []
  }

  const paint = () => {
    frame = 0
    const buffer = term.buffer.active
    const wanted = yourMessageRows(readRowStarts(buffer), mark)
    const painted = new Set<number>()
    const before = markers.length
    markers = markers.filter((marker) => {
      const keep = !marker.isDisposed && wanted[marker.line] === true && !painted.has(marker.line)
      if (keep) painted.add(marker.line)
      else marker.dispose()
      return keep
    })
    let changed = markers.length !== before
    const cursorLine = buffer.baseY + buffer.cursorY
    wanted.forEach((want, line) => {
      if (!want || painted.has(line)) return
      const marker = term.registerMarker(line - cursorLine)
      const decoration = term.registerDecoration({
        marker,
        width: term.cols,
        backgroundColor: colors.background,
        foregroundColor: colors.foreground,
        layer: 'bottom',
      })
      if (decoration) markers.push(marker)
      else marker.dispose()
      changed = true
    })
    // The renderer applies decoration colors when it draws a row; a new or removed decoration does not draw it.
    if (changed) term.refresh(0, term.rows - 1)
  }

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(paint)
  }
  const repaint = () => {
    clear()
    schedule()
  }
  // Markers belong to one screen, but the renderer paints their row numbers on the active one.
  const subs = [term.onWriteParsed(schedule), term.onResize(repaint), term.buffer.onBufferChange(repaint)]

  return {
    dispose: () => {
      cancelAnimationFrame(frame)
      subs.forEach((sub) => sub.dispose())
      clear()
    },
  }
}
