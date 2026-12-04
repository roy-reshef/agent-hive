'use client'

/**
 * Reminders in the browser: one store for the tab, the alert and the badge,
 * and the calls that change a reminder.
 *
 * WHAT: useReminders holds the list; useRemindersSync loads it when the
 * shell mounts, at each reminders_changed event, after the event stream
 * connects again, and every RETRY_MS while the last load failed. Each change
 * goes to the BFF, then loads the list again.
 * WHY one store: the Reminders tab, the alert and the tab badge show the
 * same list, so one request serves all three.
 */

import { useEffect, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { subscribeMinute } from '@/components/shell/header-clock'
import { errorMessage, fetchToolApi, toolUrl } from '@/lib/agent-tools/client/api'
import { SESSION_EVENT, SSE_RECONNECTED_EVENT, type SSEEvent } from '@/lib/agent-tools/client/live-updates'
import type { Reminder, ReminderInput, ReminderList, ReminderPatch } from '@/types/reminders'

/** The SSE event that ingest sends after each change and each fire. */
export const REMINDERS_CHANGED_EVENT = 'reminders_changed'

interface RemindersState {
  /** All reminders, the earliest due first */
  reminders: Reminder[]
  /** False until the first load answered */
  loaded: boolean
  /** Why the last load failed; null after a good one */
  error: string | null
}

/**
 * Time to the next load after a failed one.
 *
 * WHY: when the page opens while ingest is down or busy (a restart, a
 * re-index), no event says that it is back.
 */
export const RETRY_MS = 5_000

/** The reminders of this tab. */
export const useReminders = create<RemindersState>(() => ({ reminders: [], loaded: false, error: null }))

/**
 * Load the list into the store.
 *
 * @param toolId - Current tool
 * @returns False when the load failed
 */
export async function loadReminders(toolId: string): Promise<boolean> {
  try {
    const data = await fetchToolApi<ReminderList>(toolId, '/reminders', undefined, { cache: 'no-store' })
    useReminders.setState({ reminders: data.reminders, loaded: true, error: null })
    return true
  } catch (err) {
    useReminders.setState({ error: errorMessage(err, 'Could not load the reminders') })
    return false
  }
}

/**
 * Send one change, then load the list again.
 *
 * @param toolId - Current tool
 * @param path   - Below /reminders: '' or '/<id>'
 * @param method - POST, PATCH or DELETE
 * @param body   - JSON body, if any
 * @returns null when it was saved, else the reason
 */
async function sendChange(toolId: string, path: string, method: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(toolUrl(toolId, `/reminders${path}`), {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (!res.ok) {
      const data = await res.json().catch(() => ({})) as { error?: string }
      return data.error ?? 'The change was not saved'
    }
  } catch {
    return 'The dashboard does not answer'
  }
  await loadReminders(toolId)
  return null
}

/**
 * Add a reminder.
 *
 * @param toolId - Current tool
 * @param input  - The new reminder
 * @returns null when it was saved, else the reason
 */
export function createReminder(toolId: string, input: ReminderInput): Promise<string | null> {
  return sendChange(toolId, '', 'POST', input)
}

/**
 * Change a reminder: edit, postpone, done or reopen.
 *
 * @param toolId - Current tool
 * @param id     - Reminder id
 * @param patch  - The fields to change
 * @returns null when it was saved, else the reason
 */
export function patchReminder(toolId: string, id: number, patch: ReminderPatch): Promise<string | null> {
  return sendChange(toolId, `/${id}`, 'PATCH', patch)
}

/**
 * Delete a reminder.
 *
 * @param toolId - Current tool
 * @param id     - Reminder id
 * @returns null when it was deleted, else the reason
 */
export function deleteReminder(toolId: string, id: number): Promise<string | null> {
  return sendChange(toolId, `/${id}`, 'DELETE')
}

/**
 * Hook: keep the store current. Mount once, in the shell (ReminderAlert).
 *
 * WHY the re-sent SSE events (SESSION_EVENT): the shell has the one event
 * stream of the tab; a second stream would count as a second open tab when
 * ingest decides about a desktop notification.
 *
 * @param toolId - Current tool
 */
export function useRemindersSync(toolId: string): void {
  useEffect(() => {
    let alive = true
    let retry: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      clearTimeout(retry)
      const ok = await loadReminders(toolId)
      if (!ok && alive) retry = setTimeout(() => void load(), RETRY_MS)
    }
    void load()
    const listener = (e: Event) => {
      const { event } = (e as CustomEvent<SSEEvent>).detail
      if (event === REMINDERS_CHANGED_EVENT || event === SSE_RECONNECTED_EVENT) void load()
    }
    window.addEventListener(SESSION_EVENT, listener)
    return () => {
      alive = false
      clearTimeout(retry)
      window.removeEventListener(SESSION_EVENT, listener)
    }
  }, [toolId])
}

/** Now, cut to the minute, so the value stays the same within a minute. */
const currentMinuteMs = () => Math.floor(Date.now() / 60_000) * 60_000

/**
 * Hook: now (epoch ms, whole minutes), new at each minute.
 *
 * WHY: a time shows its date only when it is not today, and "today" changes
 * at midnight.
 * WHY 0 on the server, not NaN: the server renders no reminder, and React
 * compares two server values with !==, which is always true for NaN.
 */
export function useMinuteNow(): number {
  return useSyncExternalStore(subscribeMinute, currentMinuteMs, () => 0)
}
