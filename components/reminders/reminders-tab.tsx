'use client'

/**
 * The Reminders tab of the bottom panel: your reminders, with New, Edit,
 * Postpone, Done and Delete.
 *
 * WHAT: the due reminders first (amber), then the coming ones, each the
 * earliest first, then a closed Done group, the last done first. While the
 * browser does not allow notifications, a line asks for it.
 * WHY that line: without the permission, a reminder that fires while this
 * tab is hidden shows only when you come back to the tab.
 */

import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { formatNextRun } from '@/components/hive/jobs-tab'
import { groupReminders } from '@/lib/reminders/alerts'
import { useMinuteNow, useReminders } from '@/lib/reminders/client'
import { requestPermission, usePermission } from '@/lib/notifications/permission'
import type { Reminder } from '@/types/reminders'
import { ReminderActions } from './reminder-actions'
import { ReminderDialog } from './reminder-dialog'

/**
 * The rows of one group.
 *
 * @param reminders - The reminders of the group
 * @param due       - True for the due group: its time shows in amber
 * @param nowMs     - Now, for the date when it is not today
 * @param onEdit    - Opens the dialog for a reminder
 */
function ReminderRows({ reminders, due, nowMs, onEdit }: {
  reminders: Reminder[]
  due: boolean
  nowMs: number
  onEdit: (reminder: Reminder) => void
}) {
  return reminders.map((reminder) => (
    <tr key={reminder.id} className={due ? 'reminders-row is-due' : 'reminders-row'}>
      <td className="reminders-when num">{due ? 'Due ' : ''}{formatNextRun(reminder.dueAt, nowMs)}</td>
      <td className="reminders-text" title={reminder.details ? `${reminder.title}\n\n${reminder.details}` : reminder.title}>
        {reminder.title}
        {reminder.details && <span className="reminders-details">{reminder.details}</span>}
      </td>
      <td className="reminders-action">
        <ReminderActions reminder={reminder} onEdit={() => onEdit(reminder)} />
      </td>
    </tr>
  ))
}

/** The line that asks for the browser permission; none when it is given or the browser has none. */
function PermissionHint() {
  const permission = usePermission()
  if (permission === 'denied') {
    return <span className="reminders-hint">Desktop notifications are blocked for this site. Allow them in the browser site settings, so a reminder shows while this tab is hidden.</span>
  }
  if (permission !== 'default') return null
  return (
    <span className="reminders-hint">
      Allow desktop notifications, so a reminder shows while this tab is hidden.{' '}
      <button type="button" className="btn reminder-btn" onClick={() => void requestPermission()}>Allow</button>
    </span>
  )
}

/** The Reminders tab content. */
export function RemindersTab() {
  const { reminders, loaded, error } = useReminders(useShallow((s) => ({ reminders: s.reminders, loaded: s.loaded, error: s.error })))
  const nowMs = useMinuteNow()
  // null: closed; 'new': a new reminder; else the reminder to change.
  const [editing, setEditing] = useState<Reminder | 'new' | null>(null)
  const { due, upcoming, done } = groupReminders(reminders)
  const open = due.length + upcoming.length

  return (
    <div className="reminders">
      <div className="reminders-head">
        <button type="button" className="btn reminder-btn" onClick={() => setEditing('new')}>New reminder</button>
        <PermissionHint />
      </div>
      {error && <div className="reminder-error" role="alert">{error}</div>}
      {loaded && open === 0 && <div className="hive-panel-message">No open reminders. Add one with New reminder.</div>}
      {open > 0 && (
        <table className="reminders-table">
          <tbody>
            <ReminderRows reminders={due} due nowMs={nowMs} onEdit={setEditing} />
            <ReminderRows reminders={upcoming} due={false} nowMs={nowMs} onEdit={setEditing} />
          </tbody>
        </table>
      )}
      {done.length > 0 && (
        <details className="reminders-done">
          <summary>Done ({done.length})</summary>
          <table className="reminders-table">
            <tbody>
              <ReminderRows reminders={done} due={false} nowMs={nowMs} onEdit={setEditing} />
            </tbody>
          </table>
        </details>
      )}
      {editing && <ReminderDialog reminder={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
