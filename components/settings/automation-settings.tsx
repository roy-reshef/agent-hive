'use client'

/**
 * Automation section of the settings page.
 *
 * WHAT: every value of the software factory of one profile: the loop, the
 * limits, the approvals and git, then the Agents section with one part for
 * each agent (the work agent, the text all stages share, and each stage), with
 * all its settings and its prompt last. A switch or a choice saves at once; a number, a text, a prompt or a
 * tool list has Save. A changed value has "Reset to default". A limit above
 * its default, or a risky choice, shows a warning. A setting that another
 * value makes useless is disabled, with the reason.
 * WHY each agent in a part you open and close: an agent has six or seven
 * settings and a long prompt, so the page stays short; the title of a closed
 * part counts its warnings.
 * WHY a profile choice on top: each profile has its own connectors, plan
 * limits and agents, so each has its own values.
 * WHY read-only without terminal control: these values steer agents that run
 * with no one watching, so ingest takes a change only with the control token.
 */

import { useCallback, useEffect, useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { fetchToolApi, toolUrl } from '@/lib/agent-tools/client/api'
import { useProfileNames } from '@/lib/profiles/use-profile-names'
import { choiceLabel, fieldText, inactiveReason, parseField, rowWarning, splitSettings } from '@/lib/settings/automation'
import { cn } from '@/lib/utils'
import { useNewAgentsAvailable } from '@/components/terminal/new-agent'
import type { AutomationSetting, AutomationSettings as AutomationSettingsData, AutomationValue } from '@/types/automation'

interface RowProps {
  toolId: string
  profile: string
  setting: AutomationSetting
  /** True when a change cannot be saved (no terminal control) */
  readOnly: boolean
  /** Why the setting has no effect now (another value makes it useless), or null */
  inactive: string | null
  /** The warning the row shows, or null */
  warning: string | null
  /** Called with the setting as ingest stored it */
  onSaved: (setting: AutomationSetting) => void
}

/**
 * One setting: label, note, warning and error on the left (or above, for a
 * prompt), the control, Save and "Reset to default".
 */
function AutomationSettingRow({ toolId, profile, setting, readOnly, inactive, warning, onSaved }: RowProps) {
  const id = useId()
  const labelId = `${id}-label`
  const noteId = `${id}-note`
  const inactiveId = `${id}-inactive`
  const [draft, setDraft] = useState(fieldText(setting.value))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const disabled = readOnly || saving || inactive !== null
  const stacked = setting.kind === 'prompt' || setting.kind === 'tools'
  const parsed = parseField(setting, draft)
  const canSave = !disabled && parsed !== 'invalid' && parsed !== setting.value

  const send = async (method: 'PUT' | 'DELETE', value?: AutomationValue) => {
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(toolUrl(toolId, `/automation/settings/${encodeURIComponent(profile)}/${setting.key}`), {
        method,
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        ...(method === 'PUT' && { body: JSON.stringify({ value }) }),
      })
      const answer = (await res.json().catch(() => ({}))) as Partial<AutomationSetting> & { error?: string }
      if (!res.ok) setError(answer.error ?? 'The value was not saved.')
      else onSaved(answer as AutomationSetting)
    } catch {
      setError('The dashboard does not answer.')
    } finally {
      setSaving(false)
    }
  }

  const save = (
    <button type="button" className="btn" disabled={!canSave} onClick={() => { if (parsed !== 'invalid') void send('PUT', parsed) }}>
      Save
    </button>
  )
  const reset = setting.value !== setting.default && (
    <button type="button" className="btn" disabled={disabled} onClick={() => void send('DELETE')}>
      Reset to default
    </button>
  )
  const field = { 'aria-labelledby': labelId, 'aria-describedby': inactive ? `${noteId} ${inactiveId}` : noteId, disabled }

  let control
  switch (setting.kind) {
    case 'switch':
      control = (
        <button
          type="button"
          role="switch"
          aria-checked={setting.value === true}
          {...field}
          className="settings-switch"
          onClick={() => void send('PUT', setting.value !== true)}
        >
          <span className="switch-track" aria-hidden="true" />
        </button>
      )
      break
    case 'model':
    case 'mode':
      control = (
        <select className="settings-select" {...field} value={String(setting.value)} onChange={(event) => void send('PUT', event.target.value)}>
          {(setting.choices ?? []).map((choice) => <option key={choice} value={choice}>{choiceLabel(choice)}</option>)}
        </select>
      )
      break
    case 'number':
      control = (
        <>
          <input
            type="text"
            inputMode="decimal"
            className="settings-days"
            {...field}
            aria-invalid={parsed === 'invalid'}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          {setting.unit && <span className="settings-row-note">{setting.unit}</span>}
          {save}
        </>
      )
      break
    case 'text':
      control = (
        <>
          <input type="text" className="settings-text" {...field} value={draft} onChange={(event) => setDraft(event.target.value)} />
          {save}
        </>
      )
      break
    default:
      control = (
        <>
          <textarea
            className="settings-prompt"
            {...field}
            rows={setting.kind === 'prompt' ? 8 : 5}
            spellCheck={setting.kind === 'prompt'}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          <div className="settings-automation-buttons">{save}{reset}</div>
        </>
      )
  }

  return (
    <div className={cn('settings-row', stacked && 'is-stacked')}>
      <div className="settings-row-text">
        <span id={labelId} className="settings-row-label">{setting.label}</span>
        <span id={noteId} className="settings-row-note">{setting.note}</span>
        {inactive && <span id={inactiveId} className="settings-row-note">{inactive}</span>}
        {warning && <span className="settings-row-warning">{warning}</span>}
        {error && <span className="settings-row-error" role="alert">{error}</span>}
      </div>
      <div className={cn('settings-automation-control', stacked && 'is-stacked')}>
        {control}
        {!stacked && reset}
      </div>
    </div>
  )
}

export function AutomationSettings() {
  const { toolId } = useAgentTool()
  const profiles = useProfileNames()
  const controlOn = useNewAgentsAvailable(toolId)
  const [chosen, setChosen] = useState('')
  const profile = profiles.includes(chosen) ? chosen : (profiles[0] ?? '')
  const [data, setData] = useState<AutomationSettingsData | null>(null)
  const [loadError, setLoadError] = useState(false)

  useEffect(() => {
    if (!profile) return
    let alive = true
    fetchToolApi<AutomationSettingsData>(toolId, `/automation/settings/${encodeURIComponent(profile)}`, undefined, { cache: 'no-store' })
      .then((answer) => {
        if (!alive) return
        setData(answer)
        setLoadError(false)
      })
      .catch(() => { if (alive) setLoadError(true) })
    return () => { alive = false }
  }, [toolId, profile])

  const saved = useCallback((setting: AutomationSetting) => {
    setData((current) => current && { ...current, settings: current.settings.map((each) => (each.key === setting.key ? setting : each)) })
  }, [])

  const shown = data?.profile === profile ? data : null
  const parts = shown ? splitSettings(shown.settings) : null
  const row = (setting: AutomationSetting, all: AutomationSetting[]) => (
    // The key holds the value, so the field shows the stored value after a save or a reset.
    <AutomationSettingRow
      key={`${profile}:${setting.key}:${fieldText(setting.value)}`}
      toolId={toolId}
      profile={profile}
      setting={setting}
      readOnly={!controlOn}
      inactive={inactiveReason(setting, all)}
      warning={rowWarning(setting, all)}
      onSaved={saved}
    />
  )
  return (
    <>
      <h2 className="settings-panel-title">Automation</h2>
      <p className="settings-intro">
        The software factory of a profile. A work agent looks for work on its interval. Each new work item then goes
        through the sanitizer, the planner and the plan critic, your approval, and the coder and the code critic, with
        the checks of the plan run by AgentHive between them, in its own git worktrees. Off by default.
      </p>
      {!controlOn && (
        <p className="settings-warning" role="status">
          You can change these values only with terminal control: start the dashboard with agenthive serve.
        </p>
      )}
      {profiles.length > 1 && (
        <div role="group" aria-label="Profile" className="seg is-small settings-profiles">
          {profiles.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={name === profile}
              onClick={() => setChosen(name)}
              className={cn('seg-option', name === profile && 'is-active')}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      {loadError && <p className="settings-row-error" role="alert">The automation settings did not load.</p>}
      {shown && parts && parts.factory.map(({ group, settings }) => (
        <section key={group} aria-label={group}>
          <h3 className="settings-group-title">{group}</h3>
          {settings.map((setting) => row(setting, shown.settings))}
        </section>
      ))}
      {shown && parts && parts.agents.length > 0 && (
        <section aria-label="Agents">
          <h3 className="settings-group-title">Agents</h3>
          {parts.agents.map(({ group, settings }) => {
            const warnings = settings.filter((setting) => rowWarning(setting, shown.settings)).length
            return (
              <details key={`${profile}:${group}`} className="settings-agent">
                <summary className="settings-agent-title">
                  <ChevronRight className="settings-agent-chevron" aria-hidden="true" />
                  <span>{group}</span>
                  {warnings > 0 && (
                    <span className="settings-row-warning">{warnings === 1 ? '1 warning' : `${warnings} warnings`}</span>
                  )}
                </summary>
                {settings.map((setting) => row(setting, shown.settings))}
              </details>
            )
          })}
        </section>
      )}
    </>
  )
}
