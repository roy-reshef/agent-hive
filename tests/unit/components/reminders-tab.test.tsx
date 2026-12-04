// @vitest-environment jsdom

/**
 * Reminders tab tests
 *
 * WHY: the tab must show the due reminders first and the done ones apart;
 * New must send a full reminder; Postpone must send a new time; Edit must not
 * send an unchanged time (it would fire an open reminder again); Delete must
 * ask first; and the tab must ask for the browser permission while it is missing.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Reminder } from '@/types/reminders'

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', href: (route: string) => `/claude-code${route}` }),
}))

import { RemindersTab } from '@/components/reminders/reminders-tab'
import { useReminders } from '@/lib/reminders/client'

const reminder = (over: Partial<Reminder>): Reminder => ({
  id: 1, title: 'Check PR', details: '', dueAt: '2026-12-04T10:00:00.000Z', firedAt: null, doneAt: null, ...over,
})

/** Notification with a permission; the tab only reads it. */
const notificationWith = (permission: NotificationPermission) => ({ permission, requestPermission: vi.fn(async () => 'granted') })

/** A fake BFF that answers every change with {} and every list with the store's list. */
function stubBff() {
  const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method ? Response.json({}) : Response.json({ reminders: useReminders.getState().reminders }))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

/** The calls that changed something: [url, method, body]. */
const changes = (fetchSpy: ReturnType<typeof stubBff>) => fetchSpy.mock.calls
  .filter(([, init]) => init?.method)
  .map(([url, init]) => [url, init?.method, init?.body ? JSON.parse(String(init.body)) : undefined])

describe('RemindersTab', () => {
  beforeEach(() => vi.stubGlobal('Notification', notificationWith('granted')))

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    useReminders.setState(useReminders.getInitialState(), true)
  })

  it('lists the due reminders first, then the coming ones, and the done ones in a closed group', () => {
    useReminders.setState({
      loaded: true,
      reminders: [
        reminder({ id: 1, title: 'Coming', dueAt: '2026-12-04T09:00:00.000Z' }),
        reminder({ id: 2, title: 'Fired', dueAt: '2026-12-04T10:00:00.000Z', firedAt: '2026-12-04T10:00:05.000Z' }),
        reminder({ id: 3, title: 'Finished', doneAt: '2026-12-04T08:00:00.000Z' }),
      ],
    })
    render(<RemindersTab />)
    const rows = screen.getAllByRole('row').map((row) => row.querySelector('.reminders-text')?.textContent)
    expect(rows).toEqual(['Fired', 'Coming', 'Finished'])
    expect(screen.getAllByRole('row')[0].className).toContain('is-due')
    expect(screen.getByText('Done (1)').closest('details')?.open).toBe(false)
  })

  it('says how to add one when no reminder is open', () => {
    useReminders.setState({ loaded: true, reminders: [] })
    render(<RemindersTab />)
    expect(screen.getByText('No open reminders. Add one with New reminder.')).toBeTruthy()
  })

  it('sends a new reminder with its time, title and details', async () => {
    useReminders.setState({ loaded: true, reminders: [] })
    const fetchSpy = stubBff()
    render(<RemindersTab />)
    fireEvent.click(screen.getByRole('button', { name: 'New reminder' }))
    const dialog = screen.getByRole('dialog', { name: 'New reminder' })
    fireEvent.change(dialog.querySelector('input[type="datetime-local"]')!, { target: { value: '2026-12-05T09:30' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: '  Check PR  ' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Details' }), { target: { value: 'and the CI' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(changes(fetchSpy)).toEqual([[
      '/api/agent-tools/claude-code/reminders', 'POST',
      { title: 'Check PR', details: 'and the CI', dueAt: new Date(2026, 11, 5, 9, 30).toISOString() },
    ]])
  })

  it('postpones by one hour from now', async () => {
    useReminders.setState({ loaded: true, reminders: [reminder({ firedAt: '2026-12-04T10:00:05.000Z' })] })
    const fetchSpy = stubBff()
    render(<RemindersTab />)
    const before = Date.now()
    fireEvent.change(screen.getByRole('combobox', { name: 'Postpone' }), { target: { value: '1h' } })

    await waitFor(() => expect(changes(fetchSpy)).toHaveLength(1))
    const [url, method, body] = changes(fetchSpy)[0]
    expect([url, method]).toEqual(['/api/agent-tools/claude-code/reminders/1', 'PATCH'])
    const movedMs = Date.parse(body.dueAt) - before
    expect(movedMs).toBeGreaterThanOrEqual(3_600_000)
    expect(movedMs).toBeLessThan(3_660_000)
  })

  it('sends no time on Edit when you did not change it', async () => {
    useReminders.setState({ loaded: true, reminders: [reminder({ dueAt: '2026-12-04T10:03:27.000Z' })] })
    const fetchSpy = stubBff()
    render(<RemindersTab />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), { target: { value: 'Check the PR' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(changes(fetchSpy)).toHaveLength(1))
    expect(changes(fetchSpy)[0][2]).toEqual({ title: 'Check the PR', details: '' })
  })

  it('asks before it deletes', async () => {
    useReminders.setState({ loaded: true, reminders: [reminder({})] })
    const fetchSpy = stubBff()
    render(<RemindersTab />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByText('Delete this reminder?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(changes(fetchSpy)).toEqual([])

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(changes(fetchSpy)).toEqual([['/api/agent-tools/claude-code/reminders/1', 'DELETE', undefined]]))
  })

  it('asks for the browser permission only while it is missing', () => {
    useReminders.setState({ loaded: true, reminders: [] })
    const notification = notificationWith('default')
    vi.stubGlobal('Notification', notification)
    render(<RemindersTab />)
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    expect(notification.requestPermission).toHaveBeenCalled()
    cleanup()

    vi.stubGlobal('Notification', notificationWith('denied'))
    render(<RemindersTab />)
    expect(screen.getByText(/blocked for this site/)).toBeTruthy()
    cleanup()

    vi.stubGlobal('Notification', notificationWith('granted'))
    render(<RemindersTab />)
    expect(screen.queryByText(/desktop notifications/i)).toBeNull()
  })
})
