'use client'

/**
 * Live usage refresh setting (the Plan usage settings section).
 *
 * WHAT: a stored on/off value in this browser, off by default. When off,
 * the header shows the plan usage reading Claude Code last saved and sends
 * no token. When on, AgentHive asks Anthropic for current usage, which sends
 * the profile's Claude login token (see ingest/usage/plan-usage.ts).
 * WHY off by default and its own setting: Anthropic's terms do not allow
 * third-party tools to use Claude subscription credentials, so the token
 * request must be the user's explicit choice, not the default.
 */

import { storedSetting } from '@/lib/stored-setting'

/** A stored boolean, or null when the saved text is not one. */
function parseBool(raw: string): boolean | null {
  if (raw === 'true') return true
  return raw === 'false' ? false : null
}

export const useLiveUsage = storedSetting('agenthive:usage:live', false, parseBool)
