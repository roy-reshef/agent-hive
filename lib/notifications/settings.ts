'use client'

/**
 * Notification settings: one stored setting per switch of the Notifications
 * section of the settings page.
 *
 * WHAT: each setting is a hook over localStorage (storedSetting), so the
 * settings page and the notifier in the shell share one value per tab.
 * WHY in this browser: the browser gives the notification permission per
 * browser, so the settings that go with it are per browser too.
 */

import { useMemo } from 'react'
import { storedSetting } from '@/lib/stored-setting'
import type { AlertSettings } from './alerts'

/** The wait choices before a notification, in seconds. */
export const ALERT_WAIT_SECONDS = [0, 5, 15, 30, 60] as const
export type AlertWaitSeconds = (typeof ALERT_WAIT_SECONDS)[number]

/**
 * A stored switch value, or null when the text is not one.
 *
 * @param raw - The stored text
 */
export function parseSwitch(raw: string): boolean | null {
  if (raw === 'true') return true
  return raw === 'false' ? false : null
}

/**
 * A stored wait, or null when it is not one of the choices.
 *
 * @param raw - The stored text
 */
export function parseWaitSeconds(raw: string): AlertWaitSeconds | null {
  const seconds = raw.trim() === '' ? NaN : Number(raw)
  return ALERT_WAIT_SECONDS.find((choice) => choice === seconds) ?? null
}

/** The main switch. Off until you turn it on, because the browser must ask you first. */
export const useAlertsOn = storedSetting('agenthive:notify:on', false, parseSwitch)
export const useAlertQuestion = storedSetting('agenthive:notify:question', true, parseSwitch)
export const useAlertPermission = storedSetting('agenthive:notify:permission', true, parseSwitch)
/** Off by default: most finished turns do not need you at once. */
export const useAlertTurnDone = storedSetting('agenthive:notify:turn-done', false, parseSwitch)
/** 15 s by default: a fast answer in your own terminal then sends nothing. */
export const useAlertWait = storedSetting<AlertWaitSeconds>('agenthive:notify:wait-seconds', 15, parseWaitSeconds)
export const useAlertSound = storedSetting('agenthive:notify:sound', true, parseSwitch)
export const useAlertDetails = storedSetting('agenthive:notify:details', true, parseSwitch)

/**
 * Hook: the stored settings as the alert rules read them, plus the sound.
 *
 * WHY "on" is not the stored main switch alone: the notifier passes the
 * browser permission in, so a revoked permission means off.
 *
 * @param allowed - Whether the browser allows notifications
 */
export function useAlertSettings(allowed: boolean): AlertSettings & { sound: boolean } {
  const [on] = useAlertsOn()
  const [question] = useAlertQuestion()
  const [permission] = useAlertPermission()
  const [turnDone] = useAlertTurnDone()
  const [waitSeconds] = useAlertWait()
  const [sound] = useAlertSound()
  const [details] = useAlertDetails()
  return useMemo(
    () => ({ on: on && allowed, question, permission, turnDone, waitMs: waitSeconds * 1000, details, sound }),
    [on, allowed, question, permission, turnDone, waitSeconds, details, sound],
  )
}
