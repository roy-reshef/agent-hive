'use client'

/**
 * Browser permission for desktop notifications.
 *
 * WHAT: the current permission as a hook, and the request that asks you.
 * WHY a hook that updates on focus: you change the permission in the
 * browser's site settings, outside the page; the page reads it again when
 * you come back to it.
 */

import { useSyncExternalStore } from 'react'

/** The browser permission, or "unsupported" when the browser has no Notification API. */
export type AlertPermission = NotificationPermission | 'unsupported'

const listeners = new Set<() => void>()

/**
 * The current permission.
 *
 * @param scope - Where to look for the Notification API (the window)
 */
export function readPermission(scope: { Notification?: { permission: NotificationPermission } } = globalThis): AlertPermission {
  return scope.Notification ? scope.Notification.permission : 'unsupported'
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange)
  window.addEventListener('focus', onChange)
  return () => {
    listeners.delete(onChange)
    window.removeEventListener('focus', onChange)
  }
}

/**
 * Ask the browser for permission. Call it only from a click: Firefox asks
 * only then.
 *
 * @returns The permission after you answered
 */
export async function requestPermission(): Promise<AlertPermission> {
  if (readPermission() === 'unsupported') return 'unsupported'
  const result = await Notification.requestPermission()
  listeners.forEach((listener) => listener())
  return result
}

/**
 * Hook: the current permission. "default" on the server, so the first render
 * does not claim that the browser cannot notify.
 */
export function usePermission(): AlertPermission {
  return useSyncExternalStore(subscribe, () => readPermission(), () => 'default')
}
