// @vitest-environment jsdom

/**
 * Delete session tests: the Delete button of the session page.
 *
 * WHY: Delete removes a session for good. It must ask first, call the delete
 * route only after "Delete", reload the session lists, leave the page after
 * it worked, and show why it failed.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DeleteSessionButton } from '@/components/terminal/delete-session'
import { SESSION_REFRESH_EVENT } from '@/lib/agent-tools/client-hooks'

/** A fake BFF delete route answering with `status` and `body`. */
function stubDelete(status: number, body: unknown) {
  const fetchSpy = vi.fn(async () => Response.json(body, { status }))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('DeleteSessionButton', () => {
  it('deletes only after Delete in the confirm step, then reloads the lists and leaves the page', async () => {
    const fetchSpy = stubDelete(200, { deleted: true, sessions: 1 })
    const refreshed = vi.fn()
    window.addEventListener(SESSION_REFRESH_EVENT, refreshed)
    const onDeleted = vi.fn()
    render(<DeleteSessionButton toolId="claude-code" sessionId="s-1" label="app" onDeleted={onDeleted} />)

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(screen.getByRole('dialog', { name: 'Delete app' })).toHaveTextContent('This cannot be undone.')
    expect(fetchSpy).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog', { name: 'Delete app' })
    fireEvent.click(dialog.querySelector('.end-session-confirm') as HTMLElement)

    await waitFor(() => expect(onDeleted).toHaveBeenCalled())
    expect(fetchSpy).toHaveBeenCalledWith('/api/agent-tools/claude-code/sessions/s-1/delete', { method: 'POST' })
    expect(refreshed).toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Delete app' })).not.toBeInTheDocument()
    window.removeEventListener(SESSION_REFRESH_EVENT, refreshed)
  })

  it('shows why it failed and stays on the page', async () => {
    stubDelete(409, { error: 'A claude outside agenthive tmux may still write this session.' })
    const onDeleted = vi.fn()
    render(<DeleteSessionButton toolId="claude-code" sessionId="s-1" label="app" onDeleted={onDeleted} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    fireEvent.click(screen.getByRole('dialog', { name: 'Delete app' }).querySelector('.end-session-confirm') as HTMLElement)
    expect(await screen.findByRole('alert')).toHaveTextContent('A claude outside agenthive tmux may still write this session.')
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it('closes the confirm step on Cancel without a request', () => {
    const fetchSpy = stubDelete(200, {})
    render(<DeleteSessionButton toolId="claude-code" sessionId="s-1" label="app" onDeleted={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog', { name: 'Delete app' })).not.toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
