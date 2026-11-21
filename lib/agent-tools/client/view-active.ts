'use client'

/**
 * Whether the view around a data hook is on screen.
 *
 * WHAT: a context that a container sets to false for content it keeps
 * mounted but hides, such as a panel tab that is not selected, or a closed
 * panel. The cached data hooks then stop fetching and fetch once when it
 * turns true again.
 * WHY a context, not a hook argument: the hidden content does not know it is
 * hidden; only its container does. True by default, so content outside such
 * a container fetches as before.
 */

import { createContext, useContext } from 'react'

export const ViewActiveContext = createContext(true)

/** True while the nearest ViewActiveContext says the view is on screen. */
export function useViewActive(): boolean {
  return useContext(ViewActiveContext)
}
