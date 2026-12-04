'use client'

/**
 * Reminder dialog: the form that adds a reminder or changes one.
 *
 * WHAT: a date and time, a title and details. Save sends it and closes the
 * dialog; Cancel, Escape or a click outside it closes it with no change.
 * WHY Save sends the time only when you changed it: the field holds whole
 * minutes, so the same time sent back would move a postponed time (10:03:27
 * to 10:03) and fire an open reminder again.
 */

import { useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { createReminder, patchReminder } from '@/lib/reminders/client'
import { fromLocalInput, nextFullHour, toLocalInput } from '@/lib/reminders/time'
import { REMINDER_DETAILS_MAX, REMINDER_TITLE_MAX, type Reminder } from '@/types/reminders'

/** How many reminder dialogs are open now. */
let openDialogs = 0

/**
 * True while a reminder dialog is open.
 *
 * WHY: one Escape must close only the dialog, not also the reminder alert
 * under it. Both listen on the document, so the order of the two listeners
 * cannot decide it.
 */
export function reminderDialogOpen(): boolean {
  return openDialogs > 0
}

/**
 * The dialog.
 *
 * @param reminder - The reminder to change, or null for a new one
 * @param onClose  - Closes the dialog
 */
export function ReminderDialog({ reminder, onClose }: { reminder: Reminder | null; onClose: () => void }) {
  const { toolId } = useAgentTool()
  const [initialWhen] = useState(() => toLocalInput(reminder?.dueAt ?? nextFullHour(new Date()).toISOString()))
  const [when, setWhen] = useState(initialWhen)
  const [title, setTitle] = useState(reminder?.title ?? '')
  const [details, setDetails] = useState(reminder?.details ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const name = reminder ? 'Edit reminder' : 'New reminder'

  useEffect(() => {
    openDialogs += 1
    return () => {
      openDialogs -= 1
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const dueAt = fromLocalInput(when)
    if (!dueAt) {
      setError('Pick a date and a time')
      return
    }
    setSaving(true)
    setError(null)
    const fields = { title: title.trim(), details }
    const failed = reminder
      ? await patchReminder(toolId, reminder.id, when === initialWhen ? fields : { ...fields, dueAt })
      : await createReminder(toolId, { ...fields, dueAt })
    if (failed === null) {
      onClose()
      return
    }
    setError(failed)
    setSaving(false)
  }

  return createPortal(
    <div
      className="reminder-backdrop is-dialog"
      onPointerDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <form className="reminder-panel" role="dialog" aria-modal="true" aria-label={name} onSubmit={submit}>
        <div className="reminder-panel-head">{name}</div>
        <label className="reminder-field">
          <span className="reminder-label">When</span>
          <input
            className="reminder-input"
            type="datetime-local"
            required
            value={when}
            onChange={(e) => setWhen(e.target.value)}
          />
        </label>
        <label className="reminder-field">
          <span className="reminder-label">Title</span>
          <input
            className="reminder-input"
            type="text"
            required
            maxLength={REMINDER_TITLE_MAX}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label className="reminder-field">
          <span className="reminder-label">Details</span>
          <textarea
            className="reminder-input"
            maxLength={REMINDER_DETAILS_MAX}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
          />
        </label>
        {error && <div className="reminder-error" role="alert">{error}</div>}
        <div className="reminder-form-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn reminder-save" disabled={saving || title.trim() === ''}>
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
