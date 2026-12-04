'use client'

/**
 * The buttons of one reminder, in the Reminders tab and in the alert.
 *
 * WHAT: an open reminder has Done, Postpone (10 minutes, 1 hour, tomorrow
 * 09:00, or "Pick a time", which opens the dialog), Edit and Delete. A done
 * reminder has Reopen and Delete. Delete asks first.
 * WHY Delete asks: it cannot be undone. Done can: Reopen brings it back.
 */

import { useState } from 'react'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { deleteReminder, patchReminder } from '@/lib/reminders/client'
import { POSTPONE_CHOICES, postponeTo, type PostponeChoice } from '@/lib/reminders/time'
import { reminderState, type Reminder } from '@/types/reminders'

/** The Postpone value that opens the dialog. */
const PICK_TIME = 'pick'

/**
 * The buttons.
 *
 * @param reminder - The reminder
 * @param onEdit   - Opens the dialog for this reminder
 */
export function ReminderActions({ reminder, onEdit }: { reminder: Reminder; onEdit: () => void }) {
  const { toolId } = useAgentTool()
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (change: Promise<string | null>) => setError(await change)

  const postpone = (value: string) => {
    if (value === PICK_TIME) onEdit()
    else void run(patchReminder(toolId, reminder.id, { dueAt: postponeTo(value as PostponeChoice, new Date()).toISOString() }))
  }

  if (confirmDelete) {
    return (
      <div className="reminder-actions">
        <span>Delete this reminder?</span>
        <button type="button" className="btn reminder-btn" onClick={() => setConfirmDelete(false)}>Keep</button>
        <button type="button" className="btn reminder-btn is-danger" onClick={() => void run(deleteReminder(toolId, reminder.id))}>
          Delete
        </button>
      </div>
    )
  }

  return (
    <div className="reminder-actions">
      {error && <span className="reminder-error" role="alert">{error}</span>}
      {reminderState(reminder) === 'done' ? (
        <button type="button" className="btn reminder-btn" onClick={() => void run(patchReminder(toolId, reminder.id, { done: false }))}>
          Reopen
        </button>
      ) : (
        <>
          <button type="button" className="btn reminder-btn" onClick={() => void run(patchReminder(toolId, reminder.id, { done: true }))}>
            Done
          </button>
          <select className="reminder-postpone" aria-label="Postpone" value="" onChange={(e) => postpone(e.target.value)}>
            <option value="" disabled>Postpone</option>
            {POSTPONE_CHOICES.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            <option value={PICK_TIME}>Pick a time…</option>
          </select>
          <button type="button" className="btn reminder-btn" onClick={onEdit}>Edit</button>
        </>
      )}
      <button type="button" className="btn reminder-btn" onClick={() => setConfirmDelete(true)}>Delete</button>
    </div>
  )
}
