/**
 * Autosave of the notes panel.
 *
 * WHAT: saves the note some time after the last change, one save at a time.
 * A change made while a save runs is saved right after it. flush() saves at
 * once (the panel closes, the page hides).
 *
 * WHY one save at a time: two PUTs in flight can arrive out of order, and
 * then the older text wins. WHY a delay: one PUT per key is wasted work.
 */

/** What one save returned. */
export type NoteSaveResult = 'saved' | 'failed' | 'too_large'

/** What the panel shows. */
export type NoteSaveStatus = 'saved' | 'pending' | 'saving' | 'failed' | 'too_large'

export interface NoteSaver {
  /** The user changed the note: save it after the delay. */
  change(body: string): void
  /** Save now; resolves when no save runs (a running save goes on to the newest text). */
  flush(): Promise<void>
}

/**
 * Create the saver of one session's note.
 *
 * @param options.initial  - The note as the server has it (loaded text)
 * @param options.save     - Saves one text; it may also throw, which counts as 'failed'
 * @param options.delayMs  - Time after the last change before the save
 * @param options.onStatus - Gets every status change
 */
export function createNoteSaver(options: {
  initial: string
  save: (body: string) => Promise<NoteSaveResult>
  delayMs: number
  onStatus: (status: NoteSaveStatus) => void
}): NoteSaver {
  const { save, delayMs, onStatus } = options
  let stored = options.initial
  let latest = options.initial
  let timer: ReturnType<typeof setTimeout> | null = null
  let running = false

  const clearTimer = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }

  /** Save until the server has the newest text, or a save fails. */
  const run = async (): Promise<void> => {
    clearTimer()
    if (running) return
    running = true
    try {
      while (latest !== stored) {
        const body = latest
        onStatus('saving')
        const result = await save(body).catch((): NoteSaveResult => 'failed')
        if (result !== 'saved') {
          onStatus(result)
          return
        }
        stored = body
      }
      onStatus('saved')
    } finally {
      running = false
    }
  }

  return {
    change(body) {
      latest = body
      onStatus('pending')
      clearTimer()
      timer = setTimeout(() => void run(), delayMs)
    },
    flush: run,
  }
}
