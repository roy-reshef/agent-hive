// @vitest-environment jsdom

/**
 * Settings page: section links, and the Notifications section. The main
 * switch asks the browser first; the other settings are disabled while it is
 * off; each change is stored at once.
 */

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ href: (route: string) => `/claude-code${route}` }),
}))

import { SettingsPage } from '@/components/settings/settings-page'
import { permissionNote } from '@/components/settings/notification-settings'

/** A browser Notification API with this permission; a request gives `answer`. */
function stubNotification(permission: NotificationPermission, answer: NotificationPermission = permission) {
  const fake = {
    permission,
    requestPermission: vi.fn(async () => {
      fake.permission = answer
      return answer
    }),
  }
  vi.stubGlobal('Notification', fake)
  return fake
}

const main = () => screen.getByRole('switch', { name: 'Desktop notifications' })

describe('SettingsPage', () => {
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    vi.unstubAllGlobals()
  })

  it('lists the sections and marks the open one', () => {
    stubNotification('default')
    render(<SettingsPage section="notifications" />)
    const link = screen.getByRole('link', { name: 'Notifications' })
    expect(link.getAttribute('href')).toBe('/claude-code/settings/notifications')
    expect(link.getAttribute('aria-current')).toBe('page')
  })

  it('asks the browser when you turn notifications on, and stores the switch', async () => {
    const fake = stubNotification('default', 'granted')
    render(<SettingsPage section="notifications" />)
    expect(main().getAttribute('aria-checked')).toBe('false')
    expect(screen.getByRole('switch', { name: 'Turn done' }).hasAttribute('disabled')).toBe(true)

    await act(async () => fireEvent.click(main()))
    expect(fake.requestPermission).toHaveBeenCalledTimes(1)
    expect(main().getAttribute('aria-checked')).toBe('true')
    expect(window.localStorage.getItem('agenthive:notify:on')).toBe('true')
    expect(screen.getByRole('switch', { name: 'Turn done' }).hasAttribute('disabled')).toBe(false)
  })

  it('keeps the switch off when you do not allow', async () => {
    stubNotification('default', 'denied')
    render(<SettingsPage section="notifications" />)
    await act(async () => fireEvent.click(main()))
    expect(main().getAttribute('aria-checked')).toBe('false')
    expect(main().hasAttribute('disabled')).toBe(true)
    expect(screen.getByText(permissionNote('denied'))).toBeTruthy()
  })

  it('stores each type and behavior setting at once', () => {
    stubNotification('granted')
    window.localStorage.setItem('agenthive:notify:on', 'true')
    render(<SettingsPage section="notifications" />)

    const turnDone = screen.getByRole('switch', { name: 'Turn done' })
    expect(turnDone.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(turnDone)
    expect(turnDone.getAttribute('aria-checked')).toBe('true')
    expect(window.localStorage.getItem('agenthive:notify:turn-done')).toBe('true')

    expect(screen.getByRole('button', { name: '15 s' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '30 s' }))
    expect(window.localStorage.getItem('agenthive:notify:wait-seconds')).toBe('30')
    expect(screen.getByRole('button', { name: '30 s' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(screen.getByRole('switch', { name: 'Details' }))
    expect(window.localStorage.getItem('agenthive:notify:details')).toBe('false')
  })

  it('turns off without asking the browser', () => {
    const fake = stubNotification('granted')
    window.localStorage.setItem('agenthive:notify:on', 'true')
    render(<SettingsPage section="notifications" />)
    fireEvent.click(main())
    expect(main().getAttribute('aria-checked')).toBe('false')
    expect(fake.requestPermission).not.toHaveBeenCalled()
  })
})

describe('permissionNote', () => {
  it('tells you what to do for each permission', () => {
    expect(permissionNote('unsupported')).toMatch(/cannot show/)
    expect(permissionNote('denied')).toMatch(/site settings/)
    expect(permissionNote('default')).toMatch(/asks you/)
    expect(permissionNote('granted')).toMatch(/dashboard tab is open/)
  })
})
