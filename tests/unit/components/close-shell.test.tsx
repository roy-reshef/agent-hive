// @vitest-environment jsdom

/**
 * Close shell tests: the popover, the shell page's Close button, and the
 * right-click on a sidebar shell icon.
 *
 * WHY: closing kills the shell and the programs it runs. It must ask first,
 * call the close route only after "Close", reload the shell list so the icon
 * goes, and show why it failed.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CloseShellButton, CloseShellPopover, requestCloseShell } from '@/components/terminal/close-shell'
import { SidebarShellList } from '@/components/shell/sidebar-shells'
import { SESSION_REFRESH_EVENT } from '@/lib/agent-tools/client/live-updates'

const ANCHOR = { top: 100, right: 54, bottom: 142, left: 10 }
const CLOSE_URL = '/api/agent-tools/claude-code/shells/term-app-ab12/close'

/** A fake BFF close route answering with `status` and `body`. */
function stubClose(status: number, body: unknown) {
  const fetchSpy = vi.fn(async () => Response.json(body, { status }))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('requestCloseShell', () => {
  it('is null when the shell closed, else the reason', async () => {
    const fetchSpy = stubClose(200, { closed: true })
    expect(await requestCloseShell('claude-code', 'term-app-ab12')).toBeNull()
    expect(fetchSpy).toHaveBeenCalledWith(CLOSE_URL, { method: 'POST' })
    stubClose(404, { error: 'This shell does not run any more' })
    expect(await requestCloseShell('claude-code', 'term-app-ab12')).toBe('This shell does not run any more')
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await requestCloseShell('claude-code', 'term-app-ab12')).toBe('The dashboard does not answer')
  })
})

describe('CloseShellPopover', () => {
  const popover = (onClosed = vi.fn(), onClose = vi.fn()) => render(
    <CloseShellPopover toolId="claude-code" name="term-app-ab12" anchor={ANCHOR} side="right" withMenu onClosed={onClosed} onClose={onClose} />,
  )

  it('closes the shell only after the menu item and Close, then reloads the shell list', async () => {
    const fetchSpy = stubClose(200, { closed: true })
    const refreshed = vi.fn()
    window.addEventListener(SESSION_REFRESH_EVENT, refreshed)
    const onClosed = vi.fn()
    popover(onClosed)

    fireEvent.click(screen.getByRole('button', { name: 'Close shell' }))
    expect(screen.getByText('Close shell term-app-ab12?')).toBeInTheDocument()
    expect(fetchSpy).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    await waitFor(() => expect(onClosed).toHaveBeenCalled())
    expect(fetchSpy).toHaveBeenCalledWith(CLOSE_URL, { method: 'POST' })
    expect(refreshed).toHaveBeenCalled()
    window.removeEventListener(SESSION_REFRESH_EVENT, refreshed)
  })

  it('shows why it failed and stays open', async () => {
    stubClose(404, { error: 'This shell does not run any more' })
    const onClosed = vi.fn()
    popover(onClosed)
    fireEvent.click(screen.getByRole('button', { name: 'Close shell' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('This shell does not run any more')
    expect(onClosed).not.toHaveBeenCalled()
  })
})

describe('CloseShellButton', () => {
  it('asks first, and closes the shell after Close', async () => {
    stubClose(200, { closed: true })
    const onClosed = vi.fn()
    render(<CloseShellButton toolId="claude-code" name="term-app-ab12" onClosed={onClosed} />)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.getByText('Close shell term-app-ab12?')).toBeInTheDocument()
    expect(screen.getByText('The programs that run in it stop too.')).toBeInTheDocument()
    // The page button and the confirm button share the name; the confirm one is in the dialog.
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[1])
    await waitFor(() => expect(onClosed).toHaveBeenCalled())
    expect(screen.queryByText('Close shell term-app-ab12?')).toBeNull()
  })
})

describe('SidebarShellList right-click', () => {
  it('gives the shell and the icon to the menu, instead of the browser menu', () => {
    const onShellMenu = vi.fn()
    const shell = { name: 'term-app-ab12', startDir: '/w/app', currentDir: '/w/app' }
    render(<SidebarShellList shells={[shell]} activeName={null} shellHref={(name) => `/s/${name}`} onShellMenu={onShellMenu} />)
    const icon = screen.getByRole('link')
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    icon.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(onShellMenu).toHaveBeenCalledWith(shell, icon)
  })
})
