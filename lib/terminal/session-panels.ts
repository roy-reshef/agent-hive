/**
 * Which panels each session page has open, kept while the user visits other sessions.
 *
 * WHAT: a map in the browser tab from session id to its open panels (the
 * live terminal, the shell). The session page reads it when it mounts and
 * writes it when a panel opens or closes.
 * WHY: the session page unmounts when the user goes to another session, and
 * its state goes with it. Without the map, the user must open the panels
 * again on each return. WHY in memory: the state must last only while the
 * dashboard tab is open. A reload clears it.
 */

import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'

/** A panel of the session page that the user opens and closes. */
export type SessionPanel = 'terminal' | 'shell'

const openPanels = new Map<string, Set<SessionPanel>>()

/**
 * Whether the panel was open the last time this session page showed.
 *
 * @param sessionId - The session
 * @param panel     - The panel
 */
export function isPanelOpen(sessionId: string, panel: SessionPanel): boolean {
  return openPanels.get(sessionId)?.has(panel) ?? false
}

/**
 * Records that the panel is open or closed on this session page.
 * WHY delete empty entries: the map then holds only sessions with an open panel.
 *
 * @param sessionId - The session
 * @param panel     - The panel
 * @param open      - Whether it is open
 */
export function setPanelOpen(sessionId: string, panel: SessionPanel, open: boolean): void {
  const panels = new Set(openPanels.get(sessionId))
  if (open) panels.add(panel)
  else panels.delete(panel)
  if (panels.size > 0) openPanels.set(sessionId, panels)
  else openPanels.delete(sessionId)
}

/**
 * The open state of a session page panel, as useState, that the page finds
 * again when the user comes back to the session.
 *
 * WHAT: starts from the recorded state (or open, when `openAtStart`), and
 * records each change.
 * WHY read only at mount: the page mounts again for each session id, so
 * each session starts from its own record.
 *
 * @param sessionId   - The session of the page
 * @param panel       - The panel
 * @param openAtStart - Open it even when the record says closed (the flag of the Hive card's Terminal link)
 */
export function useSessionPanel(
  sessionId: string,
  panel: SessionPanel,
  openAtStart = false,
): [boolean, Dispatch<SetStateAction<boolean>>] {
  const [open, setOpen] = useState(() => openAtStart || isPanelOpen(sessionId, panel))
  useEffect(() => {
    setPanelOpen(sessionId, panel, open)
  }, [sessionId, panel, open])
  return [open, setOpen]
}
