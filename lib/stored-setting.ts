'use client'

import { useSyncExternalStore } from 'react'

/**
 * A hook for one UI setting, shared by every user in this tab and kept in localStorage.
 *
 * WHAT: the hook reads the saved value (or the fallback when none is saved or
 * the text is not valid) and gives a setter that saves it and updates every user.
 * WHY useSyncExternalStore: the server render has no localStorage, so it uses
 * the fallback and React switches to the saved value after hydration, with no
 * mismatch. WHY a module value next to the storage: the setting still changes
 * when the browser blocks storage; it then lasts until the page reloads.
 *
 * @param key      - localStorage key
 * @param fallback - Value on the first visit
 * @param parse    - Saved text to a value, or null when the text is not valid
 * @returns The hook
 */
export function storedSetting<T extends string | number | boolean>(
  key: string,
  fallback: T,
  parse: (raw: string) => T | null,
): () => [T, (next: T) => void] {
  let memory: T | null = null
  let blocked = false
  const listeners = new Set<() => void>()

  const read = (): T => {
    if (!blocked) {
      try {
        const raw = window.localStorage.getItem(key)
        return raw === null ? fallback : parse(raw) ?? fallback
      } catch {
        blocked = true
      }
    }
    return memory ?? fallback
  }

  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  const write = (next: T) => {
    memory = next
    try {
      window.localStorage.setItem(key, String(next))
    } catch {
      blocked = true
    }
    listeners.forEach((listener) => listener())
  }

  return function useStoredSetting() {
    return [useSyncExternalStore(subscribe, read, () => fallback), write]
  }
}
