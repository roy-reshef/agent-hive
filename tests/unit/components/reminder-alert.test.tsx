// @vitest-environment jsdom

/**
 * Reminder alert tests
 *
 * WHY: a fired reminder must show in front of the page with its buttons;
 * Close must hide it in this tab only; Done must reach the BFF; a fire while
 * the tab is hidden must also give one browser notification, and a fire from
 * before the tab opened none (ingest showed that one with notify-send).
 */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Reminder } from '@/types/reminders'

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', href: (route: string) => `/claude-code${route}` }),
}))

import { dueLine, ReminderAlert } from '@/components/reminders/reminder-alert'
import { RemindersTab } from '@/components/reminders/reminders-tab'
import { useReminders } from '@/lib/reminders/client'
import { SESSION_EVENT } from '@/lib/agent-tools/client/live-updates'

/** The notifications the page created. */
class FakeNotification {
  static permission: NotificationPermission = 'granted'
  static all: FakeNotification[] = []
  onclick: (() => void) | null = null
  onclose: (() => void) | null = null
  close = vi.fn()
  constructor(public title: string, public options: NotificationOptions) {
    FakeNotification.all.push(this)
  }
}

const reminder = (over: Partial<Reminder> = {}): Reminder => ({
  id: 1, title: 'Check PR', details: 'and the CI', dueAt: '2026-12-04T10:00:00.000Z', firedAt: '2026-12-04T10:00:05.000Z', doneAt: null, ...over,
})

/** A fake BFF: GET answers the current list; PATCH marks reminder 1 done. */
function stubBff(initial: Reminder[]) {
  let list = initial
  const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'PATCH') {
      list = list.map((r) => ({ ...r, doneAt: '2026-12-04T10:01:00.000Z' }))
      return Response.json(list[0])
    }
    return Response.json({ reminders: list })
  })
  vi.stubGlobal('fetch', fetchSpy)
  return { fetchSpy, setList: (next: Reminder[]) => { list = next } }
}

/** Send the event that ingest sends after a change. */
const remindersChanged = () => act(() => {
  window.dispatchEvent(new CustomEvent(SESSION_EVENT, { detail: { event: 'reminders_changed', data: {} } }))
})

describe('ReminderAlert', () => {
  beforeEach(() => {
    FakeNotification.all = []
    vi.stubGlobal('Notification', FakeNotification)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    useReminders.setState(useReminders.getInitialState(), true)
  })

  it('shows each due reminder in front of the page, and Close hides it in this tab', async () => {
    stubBff([reminder(), reminder({ id: 2, title: 'Later', firedAt: null, dueAt: '2026-12-04T18:00:00.000Z' })])
    render(<ReminderAlert />)
    const alert = await screen.findByRole('alertdialog')
    expect(alert.textContent).toContain('Check PR')
    expect(alert.textContent).toContain('and the CI')
    expect(alert.textContent).not.toContain('Later')

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('marks a reminder done through the BFF, and the alert closes', async () => {
    const { fetchSpy } = stubBff([reminder()])
    render(<ReminderAlert />)
    await screen.findByRole('alertdialog')

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    const patch = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PATCH')
    expect(patch?.[0]).toBe('/api/agent-tools/claude-code/reminders/1')
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ done: true })
  })

  it('sends one browser notification for a fire while the tab is hidden, and none for an older fire', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    const old = reminder({ id: 2, title: 'Old', firedAt: '2026-12-04T09:00:00.000Z' })
    const { setList } = stubBff([old])
    render(<ReminderAlert />)
    await screen.findByRole('alertdialog')
    expect(FakeNotification.all).toHaveLength(0)

    const fresh = reminder({ firedAt: new Date(Date.now() + 1_000).toISOString() })
    setList([old, fresh])
    remindersChanged()
    await waitFor(() => expect(FakeNotification.all).toHaveLength(1))
    expect(FakeNotification.all[0].title).toBe('Check PR')
    expect(FakeNotification.all[0].options.tag).toBe('reminder-1')

    // The same fire on the next load does not notify again; done closes it.
    remindersChanged()
    setList([old, { ...fresh, doneAt: '2026-12-04T10:02:00.000Z' }])
    remindersChanged()
    await waitFor(() => expect(FakeNotification.all[0].close).toHaveBeenCalled())
    expect(FakeNotification.all).toHaveLength(1)
  })

  it('lets one Escape close only the reminder dialog over the alert', async () => {
    const { setList } = stubBff([])
    render(<><ReminderAlert /><RemindersTab /></>)
    await waitFor(() => expect(useReminders.getState().loaded).toBe(true))
    fireEvent.click(screen.getByRole('button', { name: 'New reminder' }))
    setList([reminder()])
    remindersChanged()
    await screen.findByRole('alertdialog')

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'New reminder' })).toBeNull()
    expect(screen.getByRole('alertdialog')).toBeTruthy()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('sends no browser notification while the tab is in view', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    const { setList } = stubBff([])
    render(<ReminderAlert />)
    await waitFor(() => expect(useReminders.getState().loaded).toBe(true))
    setList([reminder({ firedAt: new Date(Date.now() + 1_000).toISOString() })])
    remindersChanged()
    await screen.findByRole('alertdialog')
    expect(FakeNotification.all).toHaveLength(0)
  })
})

describe('dueLine', () => {
  it('says "Late" with the due time for a late fire', () => {
    const nowMs = new Date(2026, 11, 4, 15, 0).getTime()
    const dueAt = new Date(2026, 11, 4, 14, 0).toISOString()
    expect(dueLine(reminder({ dueAt, firedAt: new Date(2026, 11, 4, 14, 0, 10).toISOString() }), nowMs)).toBe('Due 14:00')
    expect(dueLine(reminder({ dueAt, firedAt: new Date(2026, 11, 4, 14, 30).toISOString() }), nowMs)).toBe('Late: was due 14:00')
  })
})
