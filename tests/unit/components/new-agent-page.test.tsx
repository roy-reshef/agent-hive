// @vitest-environment jsdom

/**
 * New agent page test
 *
 * WHY: a claude before its first prompt must have the top bar of any session:
 * its folder as the name, the folder, Notify and End. Before the hook tagged
 * the pane there is no session id, so Notify and End must not show yet.
 */

import '@testing-library/jest-dom/vitest'
import { Suspense } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import claudeDefinition from '@/lib/agent-tools/claude-code/definition'
import type { NewAgentStatus } from '@/types/terminal'

const mocks = vi.hoisted(() => ({ status: null as NewAgentStatus | null, replace: vi.fn() }))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), replace: mocks.replace }) }))
vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', definition: claudeDefinition, href: (path: string) => `/claude-code${path}` }),
  useProfiles: () => ({ profiles: [], loading: false }),
}))
vi.mock('@/components/terminal/new-agent', () => ({ useNewAgentStatus: () => mocks.status }))
vi.mock('@/components/terminal/session-terminal', () => ({ SessionTerminal: () => null }))
vi.mock('@/components/terminal/end-session', () => ({
  EndSessionButton: ({ sessionId, label }: { sessionId: string; label: string }) => <button type="button">End {label} {sessionId}</button>,
}))

import NewAgentPage from '@/app/(tool-shell)/[tool]/agents/[name]/page'

/** Render the page of one claude and wait for it (the params promise suspends once). */
async function renderPage(name: string) {
  const params = Promise.resolve({ tool: 'claude-code', name })
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <NewAgentPage params={params} />
      </Suspense>,
    )
  })
}

describe('NewAgentPage', () => {
  afterEach(() => {
    cleanup()
    mocks.replace.mockClear()
  })

  it('shows the session top bar with the folder as the name, Notify and End', async () => {
    mocks.status = { running: true, sessionId: 's-1', ready: false, cwd: '/w/app' }
    await renderPage('claude-app-ab12')
    expect(screen.getByRole('heading', { name: 'app' })).toBeInTheDocument()
    expect(screen.getByText('/w/app')).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: /Notify/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'End app s-1' })).toBeInTheDocument()
    expect(mocks.replace).not.toHaveBeenCalled()
  })

  it('has no Notify and no End before the hook tagged the pane', async () => {
    mocks.status = { running: true, sessionId: null, ready: false }
    await renderPage('claude-app-ab12')
    expect(screen.getByRole('heading', { name: 'New agent' })).toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: /Notify/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^End/ })).not.toBeInTheDocument()
  })

  it('says when the claude ended, and moves to the session page once the DB has it', async () => {
    mocks.status = { running: false, sessionId: null, ready: false }
    await renderPage('claude-app-ab12')
    expect(screen.getByText('This claude does not run any more.')).toBeInTheDocument()
    cleanup()

    mocks.status = { running: true, sessionId: 's-1', ready: true, cwd: '/w/app' }
    await renderPage('claude-app-ab12')
    expect(mocks.replace).toHaveBeenCalledWith('/claude-code/sessions/s-1?terminal=1')
  })
})
