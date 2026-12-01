'use client'

/**
 * Plan usage section of the settings page.
 *
 * WHAT: one switch, Live usage refresh, off by default. Off, the header shows
 * the usage reading Claude Code last saved (no network, no token). On,
 * AgentHive asks Anthropic for current usage, which sends this profile's
 * Claude login token (see ingest/usage/plan-usage.ts and lib/settings/usage.ts).
 * WHY a warning and off by default: Anthropic's terms do not allow third-party
 * tools to use Claude subscription credentials, so the token request is the
 * user's explicit, informed choice, not the default.
 */

import { SettingSwitch } from './notification-settings'
import { useLiveUsage } from '@/lib/settings/usage'

export function PlanUsageSettings() {
  const [live, setLive] = useLiveUsage()
  return (
    <>
      <h2 className="settings-panel-title">Plan usage</h2>
      <p className="settings-intro">
        The header shows how much of your Claude plan limits each profile used.
      </p>
      <p className="settings-warning" role="note">
        Live usage refresh sends this profile&apos;s Claude login token to api.anthropic.com to read
        current usage. Anthropic&apos;s terms do not allow third-party tools to use Claude subscription
        credentials, so turning this on may conflict with your plan terms. Off by default.
      </p>
      <SettingSwitch
        label="Live usage refresh"
        note="Off: the header shows the reading Claude Code last saved. On: AgentHive asks Anthropic for current usage, which sends your login token."
        checked={live}
        onChange={setLive}
      />
    </>
  )
}
