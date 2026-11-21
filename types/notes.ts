/**
 * Session notes contract between ingest, the BFF and the browser.
 *
 * WHAT: one plain-text note per session, which the user writes in the notes
 * panel of the session page (memos, text copied from the terminal).
 * WHY a shared file: ingest, the BFF and the panel must agree on the shape
 * and on the size limit.
 */

/** GET and PUT .../sessions/:id/notes response. */
export interface SessionNote {
  sessionId: string
  /** The note text; '' when the session has no note. */
  body: string
  /** ISO time of the last save; null when the session has no note. */
  updatedAt: string | null
}

/** PUT .../sessions/:id/notes request body. An empty body deletes the note. */
export interface SessionNoteUpdate {
  body: string
}

/** Largest note, in UTF-8 bytes. WHY: a big paste must not grow the DB without a limit. */
export const NOTE_MAX_BYTES = 256 * 1024

/**
 * Size of a note in UTF-8 bytes, as the limit counts it.
 *
 * @param body - Note text
 */
export function noteBytes(body: string): number {
  return new TextEncoder().encode(body).length
}
