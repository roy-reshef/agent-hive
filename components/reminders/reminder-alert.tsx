'use client'

/**
 * Reminder alert: a reminder at its time, in front of any page.
 *
 * WHAT: keeps the reminder store current (useRemindersSync), and shows each
 * fired reminder that is not done as a card in a modal, with its buttons.
 * Close (or Escape, when no reminder dialog is open over it) hides the shown
 * ones in this tab; a new fire shows again.
 * When the tab is hidden or not in focus at the fire, the browser also shows
 * a desktop notification; a click focuses the tab. A notification closes
 * when its reminder is no longer due (done, postponed or deleted anywhere).
 * WHY in the shell: you see a reminder on every page.
 * WHY the browser permission only, not the agent notification settings: you
 * asked for the reminder yourself.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { formatNextRun } from '@/components/hive/jobs-tab'
import { alertKey, dueReminders, planReminderNotifications } from '@/lib/reminders/alerts'
import { useMinuteNow, useReminders, useRemindersSync } from '@/lib/reminders/client'
import { isLate } from '@/lib/reminders/time'
import { usePermission } from '@/lib/notifications/permission'
import { useAlertSound } from '@/lib/notifications/settings'
import type { Reminder } from '@/types/reminders'
import { ReminderActions } from './reminder-actions'
import { ReminderDialog, reminderDialogOpen } from './reminder-dialog'

/** The app icon on each notification. */
const ALERT_ICON = '/brand/agenthive-icon-192.png'

/**
 * "Due 14:00", or "Late: was due 14:00" for a reminder that fired late.
 *
 * @param reminder - A fired reminder
 * @param nowMs    - Now, for the date when it is not today
 */
export function dueLine(reminder: Reminder, nowMs: number): string {
  const time = formatNextRun(reminder.dueAt, nowMs)
  return isLate(reminder) ? `Late: was due ${time}` : `Due ${time}`
}

/** The alert and the notifications. Mount once, in the shell. */
export function ReminderAlert() {
  const { toolId } = useAgentTool()
  useRemindersSync(toolId)
  const reminders = useReminders((s) => s.reminders)
  const due = useMemo(() => dueReminders(reminders), [reminders])
  const permission = usePermission()
  const [sound] = useAlertSound()
  const nowMs = useMinuteNow()
  const [openedAtMs] = useState(() => Date.now())
  const handled = useRef(new Set<string>())
  const shown = useRef(new Map<string, Notification>())
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())
  const [editing, setEditing] = useState<Reminder | null>(null)
  const visible = due.filter((reminder) => !closed.has(alertKey(reminder)))

  useEffect(() => {
    const keys = new Set(due.map(alertKey))
    for (const [key, notification] of shown.current) {
      if (keys.has(key)) continue
      notification.close()
      shown.current.delete(key)
    }
    const away = document.visibilityState === 'hidden' || !document.hasFocus()
    const plan = planReminderNotifications({ due, handled: handled.current, openedAtMs, away, allowed: permission === 'granted' })
    plan.handle.forEach((key) => handled.current.add(key))
    for (const reminder of plan.send) {
      const key = alertKey(reminder)
      const notification = new Notification(reminder.title, {
        body: reminder.details,
        tag: `reminder-${reminder.id}`,
        silent: !sound,
        icon: ALERT_ICON,
        requireInteraction: true,
      })
      notification.onclick = () => {
        window.focus()
        notification.close()
      }
      notification.onclose = () => {
        if (shown.current.get(key) === notification) shown.current.delete(key)
      }
      shown.current.set(key, notification)
    }
  }, [due, permission, sound, openedAtMs])

  const closeAll = () => setClosed((prev) => new Set([...prev, ...visible.map(alertKey)]))

  useEffect(() => {
    if (visible.length === 0) return
    const onKey = (e: KeyboardEvent) => {
      // A reminder dialog over the alert takes this Escape.
      if (e.key === 'Escape' && !reminderDialogOpen()) setClosed((prev) => new Set([...prev, ...visible.map(alertKey)]))
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [visible])

  const dialog = editing && <ReminderDialog reminder={editing} onClose={() => setEditing(null)} />
  if (visible.length === 0) return dialog || null

  return (
    <>
      {createPortal(
        <div className="reminder-backdrop">
          <section className="reminder-panel" role="alertdialog" aria-modal="true" aria-label="Reminders">
            <div className="reminder-panel-head">
              <span>{visible.length === 1 ? 'Reminder' : `${visible.length} reminders`}</span>
              <button type="button" className="icon-btn" aria-label="Close" title="Close; the reminder stays in the Reminders tab" onClick={closeAll}>
                <X />
              </button>
            </div>
            {visible.map((reminder) => (
              <article key={reminder.id} className="reminder-card">
                <div className="reminder-card-title">{reminder.title}</div>
                <div className={isLate(reminder) ? 'reminder-card-when is-late' : 'reminder-card-when'}>{dueLine(reminder, nowMs)}</div>
                {reminder.details && <div className="reminder-card-details">{reminder.details}</div>}
                <ReminderActions reminder={reminder} onEdit={() => setEditing(reminder)} />
              </article>
            ))}
          </section>
        </div>,
        document.body,
      )}
      {dialog}
    </>
  )
}
