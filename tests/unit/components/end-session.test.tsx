// @vitest-environment jsdom

/**
 * End session tests: the popover, the page's End button, and the right-click
 * on a sidebar agent icon.
 *
 * WHY: ending stops claude on the user's machine. It must ask first, call the
 * end route only after "End", reload the agent list so the icon goes, show
 * why it failed, and stay inside the window.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EndSessionButton, EndSessionPopover, popoverPosition, END_POPOVER_WIDTH } from '@/components/terminal/end-session'
import { SidebarAgents } from '@/components/shell/sidebar-agents'
import { SESSION_REFRESH_EVENT } from '@/lib/agent-tools/client-hooks'
import type { LiveAgent } from '@/types/hive'

const ANCHOR = { top: 100, right: 54, bottom: 142, left: 10 }

/** A fake BFF end route answering with `status` and `body`. */
function stubEnd(status: number, body: unknown) {
  const fetchSpy = vi.fn(async () => Response.json(body, { status }))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('popoverPosition', () => {
  it('opens right of a sidebar icon, or below a header button, inside the window', () => {
    expect(popoverPosition(ANCHOR, 'right', 1200)).toEqual({ top: 100, left: 68 })
    expect(popoverPosition({ top: 10, right: 900, bottom: 40, left: 840 }, 'below', 1200)).toEqual({ top: 48, left: 900 - END_POPOVER_WIDTH })
    expect(popoverPosition({ top: 10, right: 100, bottom: 40, left: 40 }, 'below', 1200).left).toBe(8)
    expect(popoverPosition({ top: 10, right: 1190, bottom: 40, left: 1150 }, 'right', 1200).left).toBe(1200 - END_POPOVER_WIDTH - 8)
  })
})

describe('EndSessionPopover', () => {
  const popover = (onEnded = vi.fn(), onClose = vi.fn()) => render(
    <EndSessionPopover toolId="claude-code" sessionId="s-1" label="app" anchor={ANCHOR} side="right" withMenu onEnded={onEnded} onClose={onClose} />,
  )

  it('ends the session only after the menu item and End, then reloads the agents', async () => {
    const fetchSpy = stubEnd(200, { ended: true, forced: false })
    const refreshed = vi.fn()
    window.addEventListener(SESSION_REFRESH_EVENT, refreshed)
    const onEnded = vi.fn()
    popover(onEnded)

    fireEvent.click(screen.getByRole('button', { name: 'End session' }))
    expect(screen.getByText('End claude in app?')).toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'End' }))

    await waitFor(() => expect(onEnded).toHaveBeenCalled())
    expect(fetchSpy).toHaveBeenCalledWith('/api/agent-tools/claude-code/sessions/s-1/end', { method: 'POST' })
    expect(refreshed).toHaveBeenCalled()
    window.removeEventListener(SESSION_REFRESH_EVENT, refreshed)
  })

  it('shows why it failed and stays open', async () => {
    stubEnd(404, { error: 'Session does not run in agenthive tmux' })
    const onEnded = vi.fn()
    popover(onEnded)
    fireEvent.click(screen.getByRole('button', { name: 'End session' }))
    fireEvent.click(screen.getByRole('button', { name: 'End' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Session does not run in agenthive tmux')
    expect(onEnded).not.toHaveBeenCalled()
  })

  it('closes on Escape and on a click outside', () => {
    const onClose = vi.fn()
    popover(vi.fn(), onClose)
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.pointerDown(document.body)
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})

describe('EndSessionButton', () => {
  it('asks first, and its own button closes the question again', () => {
    render(<EndSessionButton toolId="claude-code" sessionId="s-1" label="app" onEnded={() => {}} />)
    const button = screen.getByRole('button', { name: 'End' })
    fireEvent.click(button)
    expect(screen.getByText('End claude in app?')).toBeInTheDocument()
    fireEvent.pointerDown(button)
    fireEvent.click(button)
    expect(screen.queryByText('End claude in app?')).toBeNull()
  })
})

describe('SidebarAgents right-click', () => {
  it('gives the agent, its name and the icon to the menu, instead of the browser menu', () => {
    const onAgentMenu = vi.fn()
    const agent = {
      sessionId: 's-1', project: '/w/app', name: '', profile: 'personal', turns: 1, startedAt: null, updatedAt: null,
      state: 'thinking', stateSince: null, recentTools: [], skills: [], workers: 0, workerAgents: [],
      lastCompactionAt: null, outputTokensLastMinute: 0, backgroundJobs: 0, wakeAt: null, jobs: [],
      pane: { id: '%1', createdAt: null },
    } as LiveAgent
    render(
      <SidebarAgents agents={[agent]} seen={{}} activeSessionId={null} sessionHref={(id) => `/s/${id}`} toolHref={(path) => path} nowMs={0} onAgentMenu={onAgentMenu} />,
    )
    const icon = screen.getByRole('link')
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    icon.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(onAgentMenu).toHaveBeenCalledWith(agent, 'app', icon)
  })
})
