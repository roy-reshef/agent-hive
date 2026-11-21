// @vitest-environment jsdom

/**
 * Tests for the Continue dialog (components/terminal/continue-session.tsx).
 *
 * WHY: the dialog must ask only when the session can resume, must start a
 * new claude at once (and only once) when it cannot, and must show why
 * nothing starts.
 */

import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ContinueDialog } from '@/components/terminal/continue-session'

const ID = '11a32a84-08c7-4a66-8789-da26afe3fd2e'

/** A fetch that answers GET with `options` and POST with `started`; it records the POST bodies. */
function mockFetch(options: { status: number; body: unknown }, started: { status: number; body: unknown } = { status: 201, body: { name: 'claude-app-ab12' } }) {
  const posts: unknown[] = []
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toContain(`/sessions/${ID}/continue`)
    const answer = init?.method === 'POST' ? started : options
    if (init?.method === 'POST') posts.push(JSON.parse(String(init.body)))
    return new Response(JSON.stringify(answer.body), { status: answer.status })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { posts }
}

function renderDialog() {
  const onStarted = vi.fn()
  const onClose = vi.fn()
  render(<ContinueDialog toolId="claude-code" sessionId={ID} profile="personal" onStarted={onStarted} onClose={onClose} />)
  return { onStarted, onClose }
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('ContinueDialog', () => {
  it('asks to resume or start new when the session can resume', async () => {
    const { posts } = mockFetch({ status: 200, body: { cwd: '/w/app', resumable: true } })
    const { onStarted } = renderDialog()
    await act(async () => {})
    expect(screen.getByText('/w/app')).toBeInTheDocument()
    expect(screen.getByText('personal')).toBeInTheDocument()
    expect(posts).toEqual([])
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Resume' })) })
    expect(posts).toEqual([{ mode: 'resume', cols: 120, rows: 32 }])
    expect(onStarted).toHaveBeenCalledWith('claude-app-ab12')
  })

  it('starts new from the question too', async () => {
    const { posts } = mockFetch({ status: 200, body: { cwd: '/w/app', resumable: true } })
    renderDialog()
    await act(async () => {})
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Start new' })) })
    expect(posts).toEqual([{ mode: 'new', cols: 120, rows: 32 }])
  })

  it('starts a new claude once, at once, and says why it does not resume', async () => {
    const { posts } = mockFetch({ status: 200, body: { cwd: '/w/app', resumable: false, reason: 'The session looks live in another terminal.' } })
    const { onStarted } = renderDialog()
    await act(async () => {})
    expect(screen.getByText(/It cannot resume\. The session looks live in another terminal\./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
    expect(posts).toEqual([{ mode: 'new', cols: 120, rows: 32 }])
    expect(onStarted).toHaveBeenCalledOnce()
  })

  it('shows why nothing can start, and closes', async () => {
    const { posts } = mockFetch({ status: 409, body: { error: 'The session folder no longer exists: /w/old' } })
    const { onClose } = renderDialog()
    await act(async () => {})
    expect(screen.getByRole('alert')).toHaveTextContent('The session folder no longer exists: /w/old')
    expect(posts).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('shows a failed start and lets you try again', async () => {
    mockFetch({ status: 200, body: { cwd: '/w/app', resumable: true } }, { status: 502, body: { error: 'Could not start claude in tmux' } })
    const { onStarted } = renderDialog()
    await act(async () => {})
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Resume' })) })
    expect(screen.getByRole('alert')).toHaveTextContent('Could not start claude in tmux')
    expect(screen.getByRole('button', { name: 'Resume' })).toBeEnabled()
    expect(onStarted).not.toHaveBeenCalled()
  })
})
