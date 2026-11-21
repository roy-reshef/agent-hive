// @vitest-environment jsdom

/**
 * Session notes panel tests
 *
 * WHY: the panel must show the stored note, save what the user types, save
 * at once when it closes (so a quick close loses nothing), never allow
 * editing when the stored note did not load, and add the terminal selection.
 */

import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionNotes } from '@/components/notes/session-notes'

const URL_PART = '/api/agent-tools/claude-code/sessions/s-1/notes'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

/** A fake BFF that holds one note; `getStatus` other than 200 fails the GET. */
function stubBff(stored: string, getStatus = 200) {
  const puts: string[] = []
  const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe(URL_PART)
    if (init?.method === 'PUT') {
      const body = (JSON.parse(String(init.body)) as { body: string }).body
      puts.push(body)
      return jsonResponse({ sessionId: 's-1', body, updatedAt: '2026-11-15T10:00:00.000Z' })
    }
    return getStatus === 200
      ? jsonResponse({ sessionId: 's-1', body: stored, updatedAt: null })
      : jsonResponse({ error: 'down' }, getStatus)
  })
  vi.stubGlobal('fetch', fetchSpy)
  return { fetchSpy, puts }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SessionNotes', () => {
  it('shows the stored note and saves what the user types', async () => {
    const { puts } = stubBff('stored memo')
    render(<SessionNotes toolId="claude-code" sessionId="s-1" onClose={() => {}} />)

    const text = await screen.findByDisplayValue('stored memo')
    fireEvent.change(text, { target: { value: 'stored memo\nmore' } })
    expect(screen.getByRole('status')).toHaveTextContent('Unsaved')

    await waitFor(() => expect(puts).toEqual(['stored memo\nmore']), { timeout: 2000 })
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved'))
  })

  it('saves at once when the panel closes', async () => {
    const { puts } = stubBff('')
    const view = render(<SessionNotes toolId="claude-code" sessionId="s-1" onClose={() => {}} />)
    const text = await screen.findByPlaceholderText(/Saved as you type/)

    fireEvent.change(text, { target: { value: 'quick memo' } })
    view.unmount()

    await waitFor(() => expect(puts).toEqual(['quick memo']))
  })

  it('does not allow editing when the note did not load, and retries', async () => {
    const { fetchSpy } = stubBff('', 502)
    render(<SessionNotes toolId="claude-code" sessionId="s-1" onClose={() => {}} />)

    await screen.findByText('Could not load the note.')
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2))
  })

  it('adds the terminal selection, and says when nothing is selected', async () => {
    stubBff('memo')
    const selectionRef = { current: (() => 'npm test   \n') as (() => string) | null }
    render(<SessionNotes toolId="claude-code" sessionId="s-1" selectionRef={selectionRef} onClose={() => {}} />)
    await screen.findByDisplayValue('memo')

    fireEvent.click(screen.getByRole('button', { name: 'Add selection' }))
    expect(screen.getByRole('textbox')).toHaveValue('memo\nnpm test\n')

    selectionRef.current = () => ''
    fireEvent.click(screen.getByRole('button', { name: 'Add selection' }))
    expect(screen.getByText(/Nothing selected/)).toBeInTheDocument()
  })

  it('has no "Add selection" button without a terminal', async () => {
    stubBff('memo')
    render(<SessionNotes toolId="claude-code" sessionId="s-1" onClose={() => {}} />)
    await screen.findByDisplayValue('memo')
    expect(screen.queryByRole('button', { name: 'Add selection' })).not.toBeInTheDocument()
  })

  it('closes with the close button', async () => {
    stubBff('')
    const onClose = vi.fn()
    render(<SessionNotes toolId="claude-code" sessionId="s-1" onClose={onClose} />)
    await act(async () => {
      fireEvent.click(screen.getByTitle('Close the notes'))
    })
    expect(onClose).toHaveBeenCalled()
  })
})
