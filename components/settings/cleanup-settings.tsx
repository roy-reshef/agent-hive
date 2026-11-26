'use client'

/**
 * Session cleanup section of the settings page.
 *
 * WHAT: for each profile, how many days Claude Code keeps transcripts
 * (cleanupPeriodDays in its settings.json), a field to change it, and Save.
 * An empty field removes the value: Claude Code's default again. A warning
 * shows when the managed policy sets the value, because it wins. A note says
 * how long the AgentHive index keeps sessions.
 * WHY Save per profile, not at once like the other settings: it writes a file
 * of that profile, which every claude of the profile reads.
 */

import { useCallback, useEffect, useId, useState } from 'react'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { fetchToolApi, toolUrl } from '@/lib/agent-tools/client/api'
import { parseCleanupDays } from '@/lib/settings/cleanup'
import type { CleanupSettings, ProfileCleanup } from '@/types/cleanup'

/** What a profile row shows about its value. */
function valueText(profile: ProfileCleanup, defaultDays: number): string {
  return profile.days === null ? `not set (Claude Code default: ${defaultDays} days)` : `${profile.days} days`
}

/**
 * One profile: its file and value, the days field and Save.
 *
 * @param toolId   - Current tool
 * @param profile  - The profile
 * @param settings - The limits and the default
 * @param onSaved  - Called after a save, to read the section again
 */
function ProfileCleanupRow({ toolId, profile, settings, onSaved }: {
  toolId: string
  profile: ProfileCleanup
  settings: CleanupSettings
  onSaved: () => void
}) {
  const id = useId()
  const [text, setText] = useState(profile.days === null ? '' : String(profile.days))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const days = parseCleanupDays(text, settings.minDays, settings.maxDays)
  const canSave = Boolean(profile.settingsPath) && days !== 'invalid' && days !== profile.days && !saving

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(toolUrl(toolId, `/settings/cleanup/${encodeURIComponent(profile.name)}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days }),
        cache: 'no-store',
      })
      const answer = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) setError(answer.error ?? 'The value was not saved.')
      else onSaved()
    } catch {
      setError('The dashboard does not answer.')
    } finally {
      setSaving(false)
    }
  }

  const problem = error ?? profile.error
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span id={`${id}-label`} className="settings-row-label">{profile.name}</span>
        <span className="settings-row-note">
          {profile.settingsPath || 'No known config folder'} · {valueText(profile, settings.claudeDefaultDays)}
        </span>
        {problem && <span className="settings-row-error" role="alert">{problem}</span>}
      </div>
      <div className="settings-cleanup-control">
        <input
          type="text"
          inputMode="numeric"
          className="settings-days"
          aria-labelledby={`${id}-label`}
          aria-invalid={days === 'invalid'}
          placeholder={String(settings.claudeDefaultDays)}
          value={text}
          disabled={!profile.settingsPath}
          onChange={(event) => setText(event.target.value)}
        />
        <span className="settings-row-note">days</span>
        <button type="button" className="btn" disabled={!canSave} onClick={() => void save()}>
          Save
        </button>
      </div>
    </div>
  )
}

export function SessionCleanupSettings() {
  const { toolId } = useAgentTool()
  const [settings, setSettings] = useState<CleanupSettings | null>(null)
  const [loadError, setLoadError] = useState(false)

  const load = useCallback(() => {
    fetchToolApi<CleanupSettings>(toolId, '/settings/cleanup', undefined, { cache: 'no-store' })
      .then((data) => {
        setSettings(data)
        setLoadError(false)
      })
      .catch(() => setLoadError(true))
  }, [toolId])
  useEffect(load, [load])

  return (
    <>
      <h2 className="settings-panel-title">Session cleanup</h2>
      <p className="settings-intro">
        Claude Code deletes the transcripts of sessions with no activity for this many days, in each profile
        (cleanupPeriodDays). A deleted transcript cannot be resumed. A pinned mission keeps a copy in any case.
      </p>
      {loadError && <p className="settings-row-error" role="alert">The cleanup settings did not load.</p>}
      {settings?.managedDays != null && (
        <p className="settings-warning" role="alert">
          A managed policy sets cleanupPeriodDays to {settings.managedDays} days. It wins over the values below.
        </p>
      )}
      {settings?.profiles.map((profile) => (
        // The key holds the value, so the field shows the saved value after a save.
        <ProfileCleanupRow key={`${profile.name}:${profile.days}`} toolId={toolId} profile={profile} settings={settings} onSaved={load} />
      ))}
      {settings && (
        <p className="settings-row-note settings-cleanup-note">
          AgentHive keeps sessions in its index for {settings.indexDays} days: the longest value above, at least{' '}
          {settings.baseIndexDays}. A claude that runs now can keep the old value until it starts again.
        </p>
      )}
    </>
  )
}
