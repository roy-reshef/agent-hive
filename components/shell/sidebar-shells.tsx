'use client'

/**
 * Sidebar shells: one icon per shell from the "+" dialog that still runs.
 *
 * WHAT: a square tile with the initials of the folder the shell started in,
 * under the agent icons. A click opens its shell page; a right-click opens
 * the Close shell menu. The list comes from tmux (BFF GET /shells), read
 * again on a timer and after a close.
 * WHY: a shell has no session page. Without its icon you would have to
 * remember that it runs, and its name, to find it again.
 * WHY square: a terminal window, apart from the round agent icons.
 */

import { useCallback, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { usePolledToolApi, type PollOptions } from '@/lib/agent-tools/client/polling'
import { agentInitials, sessionIdOfPath } from '@/lib/hive/attention'
import { useNewAgentsAvailable } from '@/components/terminal/new-agent'
import { CloseShellPopover } from '@/components/terminal/close-shell'
import { cn } from '@/lib/utils'
import { profileColorStyle } from '@/lib/profiles/profile-color'
import { useProfileNames } from '@/lib/profiles/use-profile-names'
import type { AgentToolId } from '@/lib/agent-tools/types'
import type { ShellInfo, ShellList } from '@/types/terminal'

/**
 * How often the left bar reads the shell list.
 * WHY a short time: a new shell gets its icon, and a shell you exited loses
 * it, within a few seconds. One read is one `tmux list-sessions`.
 * WHY refreshOnEvent: Close shell sends the refresh event, so the icon of a
 * closed shell goes away at once. A sync of the session files sends it too:
 * one more cheap read.
 */
const SHELLS_POLL: PollOptions<ShellList> = {
  intervalMs: 5_000,
  fallbackError: 'Failed to load the shells',
  refreshOnEvent: true,
}

/**
 * The initials of a shell icon: from the last part of its start folder.
 *
 * @param startDir - The folder the shell started in
 */
export function shellInitials(startDir: string): string {
  return agentInitials(startDir.split('/').filter(Boolean).pop() ?? '')
}

interface SidebarShellListProps {
  shells: readonly ShellInfo[]
  /** The shell whose page is open, or null */
  activeName: string | null
  /** The shell page path of a tmux session name */
  shellHref: (name: string) => string
  /** Right-click on an icon: the shell and the icon element (for the Close shell menu) */
  onShellMenu?: (shell: ShellInfo, icon: HTMLElement) => void
  /** The configured profile names, in config order: they pick the tile color (see profileColorStyle) */
  profiles?: readonly string[]
}

/** The shell icons, on a tile in their profile color; nothing when no shell runs. */
export function SidebarShellList({ shells, activeName, shellHref, onShellMenu, profiles = [] }: SidebarShellListProps) {
  if (shells.length === 0) return null
  return (
    <div className="sidebar-shells" role="group" aria-label="Shells">
      {shells.map((shell) => {
        const profileStyle = profileColorStyle(shell.profile, profiles)
        return (
          <Link
            key={shell.name}
            href={shellHref(shell.name)}
            title={`Shell\n${shell.currentDir}`}
            aria-label={`Shell in ${shell.currentDir}`}
            className={cn('sidebar-nav-item sidebar-shell', shell.name === activeName && 'is-active', profileStyle && 'has-profile')}
            style={profileStyle}
            onContextMenu={onShellMenu && ((e) => {
              e.preventDefault()
              onShellMenu(shell, e.currentTarget)
            })}
          >
            <span className="sidebar-shell-initials" aria-hidden="true">{shellInitials(shell.startDir)}</span>
          </Link>
        )
      })}
    </div>
  )
}

/**
 * Hook: the shells from the "+" dialog that run, read on a timer.
 * WHY a hook: the left bar and the shell page share one poll (same URL), so
 * the shell page gets the profile of its shell with no extra request.
 *
 * @param toolId - Current tool
 */
export function useShells(toolId: AgentToolId): ShellInfo[] {
  return usePolledToolApi<ShellList>(toolId, '/shells', undefined, SHELLS_POLL).data?.shells ?? []
}

/** Reads the shell list on a timer, shows its icons, and the Close shell menu of a right-clicked one. */
function PolledShells() {
  const { toolId, href } = useAgentTool()
  const pathname = usePathname()
  const shells = useShells(toolId)
  const profiles = useProfileNames()
  const [menu, setMenu] = useState<{ name: string; icon: HTMLElement } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  return (
    <>
      <SidebarShellList
        shells={shells}
        activeName={sessionIdOfPath(pathname, href('/shells'))}
        shellHref={(name) => href(`/shells/${encodeURIComponent(name)}`)}
        onShellMenu={(shell, icon) => setMenu({ name: shell.name, icon })}
        profiles={profiles}
      />
      {menu && (
        <CloseShellPopover
          key={menu.name}
          toolId={toolId}
          name={menu.name}
          anchor={menu.icon.getBoundingClientRect()}
          side="right"
          withMenu
          onClose={closeMenu}
          onClosed={closeMenu}
        />
      )}
    </>
  )
}

/**
 * The shell icons of the left bar; nothing while terminal control is off.
 * WHY the check first: with control off, every read of the list would fail.
 */
export function SidebarShells() {
  const { toolId } = useAgentTool()
  return useNewAgentsAvailable(toolId) ? <PolledShells /> : null
}
