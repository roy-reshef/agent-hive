/**
 * Ordered sending of keys and size changes to an open terminal.
 *
 * WHAT: one POST at a time. Keys typed while a POST runs are joined and go
 * in the next POST; of several size changes only the last one is sent. A
 * large paste is split into messages ingest accepts.
 *
 * WHY: parallel POSTs can arrive out of order, and then claude gets the keys
 * in the wrong order. One POST per key would also be slow for fast typing.
 */

import { TERMINAL_MAX_INPUT_CHARS, type TerminalMessage } from '@/types/terminal'

/** Sends one message. A failure is dropped: the stream reconnects by itself. */
export type PostMessage = (message: TerminalMessage) => Promise<void>

export interface InputSender {
  /** Queue keys to type. */
  input(data: string): void
  /** Queue a new size; replaces a queued size. */
  resize(cols: number, rows: number): void
  /** Resolves when the queue is empty (tests). */
  idle(): Promise<void>
}

/**
 * Create a sender for one terminal.
 *
 * @param post     - Sends one message
 * @param maxChars - Most characters per input message
 */
export function createInputSender(post: PostMessage, maxChars: number = TERMINAL_MAX_INPUT_CHARS): InputSender {
  let keys = ''
  let size: { cols: number; rows: number } | null = null
  let running: Promise<void> | null = null

  /** The next message: a size change first, so the keys land at the new size. */
  const next = (): TerminalMessage | null => {
    if (size) {
      const message: TerminalMessage = { type: 'resize', ...size }
      size = null
      return message
    }
    if (keys) {
      const data = keys.slice(0, maxChars)
      keys = keys.slice(data.length)
      return { type: 'input', data }
    }
    return null
  }

  const drain = async () => {
    for (let message = next(); message; message = next()) {
      try {
        await post(message)
      } catch {
        // Dropped; see PostMessage.
      }
    }
    running = null
  }

  const kick = () => {
    if (!running) running = drain()
  }

  return {
    input(data) {
      if (!data) return
      keys += data
      kick()
    },
    resize(cols, rows) {
      size = { cols, rows }
      kick()
    },
    idle: () => running ?? Promise.resolve(),
  }
}
