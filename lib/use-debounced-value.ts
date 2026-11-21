'use client'

import { useEffect, useState } from 'react'

/**
 * Hook: a value that follows `value` only after it stays the same for `delayMs`.
 *
 * WHY: a search box changes on each key press; a request per letter loads the
 * BFF and ingest for results nobody reads. The box shows the typed text at
 * once and the request waits for a pause.
 *
 * @param value   - The value that changes fast, such as the search text
 * @param delayMs - Pause before the returned value follows
 * @returns The last value that stayed for `delayMs`; the first value at once
 */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delayMs)
    return () => clearTimeout(timer)
  }, [value, delayMs])
  return settled
}
