// @vitest-environment jsdom

/**
 * Shell page test
 *
 * WHY: the head row of a shell page shows the shell's profile color, the same
 * color as its icon in the left bar, so you see which profile the shell uses.
 */

import { Suspense } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ShellInfo } from '@/types/terminal'

const mocks = vi.hoisted(() => ({
  shells: [] as ShellInfo[],
  profiles: [{ name: 'personal' }, { name: 'org' }],
}))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code' }),
  useProfiles: () => ({ profiles: mocks.profiles, loading: false }),
}))
vi.mock('@/components/shell/sidebar-shells', () => ({ useShells: () => mocks.shells }))
vi.mock('@/components/terminal/session-terminal', () => ({ SessionTerminal: () => null }))
vi.mock('@/components/terminal/close-shell', () => ({ CloseShellButton: () => null }))

import ShellPage from '@/app/(tool-shell)/[tool]/shells/[name]/page'

/** Render the page of one shell and wait for it (the params promise suspends once). */
async function renderPage(name: string) {
  const params = Promise.resolve({ tool: 'claude-code', name })
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <ShellPage params={params} />
      </Suspense>,
    )
  })
  return screen.getByText(name).closest<HTMLElement>('.new-agent-page-head')!
}

describe('ShellPage', () => {
  afterEach(() => cleanup())

  it('tints the head row in the color of the shell profile', async () => {
    mocks.shells = [{ name: 'term-app-ab12', startDir: '/w/app', currentDir: '/w/app', profile: 'org' }]
    const head = await renderPage('term-app-ab12')
    expect(head.classList.contains('has-profile')).toBe(true)
    expect(head.style.getPropertyValue('--profile')).toBe('var(--cat-cyan)')
  })

  it('does not tint the head row of a shell without a profile', async () => {
    mocks.shells = [{ name: 'term-app-ab12', startDir: '/w/app', currentDir: '/w/app' }]
    const head = await renderPage('term-app-ab12')
    expect(head.classList.contains('has-profile')).toBe(false)
  })
})
