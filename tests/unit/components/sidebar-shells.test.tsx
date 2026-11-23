// @vitest-environment jsdom

/**
 * Sidebar shells test
 *
 * WHY: a shell from the "+" dialog has no session page. Its icon is the only
 * way back to it from the dashboard, so each running shell must show one,
 * linked to its page, with its folder in the tooltip.
 */

import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { shellInitials, SidebarShellList } from '@/components/shell/sidebar-shells'
import type { ShellInfo } from '@/types/terminal'

const SHELLS: ShellInfo[] = [
  { name: 'term-agent-hive-ab12', startDir: '/home/me/dev/agent-hive', currentDir: '/home/me/dev/agent-hive/ingest' },
  { name: 'term-web-cd34', startDir: '/home/me/web', currentDir: '/home/me/web' },
]

const renderShells = (shells: ShellInfo[], activeName: string | null = null) =>
  render(<SidebarShellList shells={shells} activeName={activeName} shellHref={(name) => `/claude-code/shells/${name}`} />)

describe('SidebarShellList', () => {
  afterEach(() => cleanup())

  it('shows nothing when no shell runs', () => {
    const { container } = renderShells([])
    expect(container.innerHTML).toBe('')
  })

  it('shows one icon per shell, linked to its page, with its folder now in the tooltip', () => {
    renderShells(SHELLS)
    const links = screen.getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual(['AH', 'WE'])
    expect(links[0].getAttribute('href')).toBe('/claude-code/shells/term-agent-hive-ab12')
    expect(links[0].getAttribute('title')).toBe('Shell\n/home/me/dev/agent-hive/ingest')
    expect(links[0].getAttribute('aria-label')).toBe('Shell in /home/me/dev/agent-hive/ingest')
  })

  it('puts each icon on a tile in the color of its profile, and none on a shell without one', () => {
    render(
      <SidebarShellList
        shells={[{ ...SHELLS[0], profile: 'org' }, SHELLS[1]]}
        activeName={null}
        shellHref={(name) => `/claude-code/shells/${name}`}
        profiles={['personal', 'org']}
      />,
    )
    const [first, second] = screen.getAllByRole('link')
    expect(first.style.getPropertyValue('--profile')).toBe('var(--cat-cyan)')
    expect(first.classList.contains('has-profile')).toBe(true)
    expect(second.classList.contains('has-profile')).toBe(false)
  })

  it('marks the shell whose page is open', () => {
    renderShells(SHELLS, 'term-web-cd34')
    const [first, second] = screen.getAllByRole('link')
    expect(first.classList.contains('is-active')).toBe(false)
    expect(second.classList.contains('is-active')).toBe(true)
  })
})

describe('shellInitials', () => {
  it('takes the last folder of the start path', () => {
    expect(shellInitials('/home/me/dev/agent-hive')).toBe('AH')
    expect(shellInitials('/home/me/web/')).toBe('WE')
    expect(shellInitials('/')).toBe('?')
  })
})
