'use client'

/**
 * Notifications section of the settings page.
 *
 * WHAT: the main switch (it asks the browser for permission when you turn
 * it on), one switch per notification type, and the behavior settings: the
 * wait before a notification, sound, and details. The agent notifier in the
 * shell reads the same stored settings.
 * WHY the type and behavior settings are disabled while the main switch is
 * off: they change nothing then, and an active control that does nothing
 * teaches you to distrust the page.
 */

import { useId, type ReactNode } from 'react'
import { requestPermission, usePermission, type AlertPermission } from '@/lib/notifications/permission'
import {
  ALERT_WAIT_SECONDS,
  useAlertDetails,
  useAlertPermission,
  useAlertQuestion,
  useAlertsOn,
  useAlertSound,
  useAlertTurnDone,
  useAlertWait,
} from '@/lib/notifications/settings'
import { cn } from '@/lib/utils'

/**
 * The note under the main switch, by browser permission.
 *
 * @param permission - The browser permission
 */
export function permissionNote(permission: AlertPermission): string {
  switch (permission) {
    case 'unsupported':
      return 'This browser cannot show notifications.'
    case 'denied':
      return 'The browser blocks notifications for this site. Allow them in the site settings (the icon left of the address), then turn this on.'
    case 'default':
      return 'When you turn this on, the browser asks you to allow notifications.'
    case 'granted':
      return 'They show while a dashboard tab is open, also in the background.'
  }
}

interface SettingRowProps {
  label: string
  note: string
  /** The control, labelled by the row */
  children: (ids: { labelId: string; noteId: string }) => ReactNode
}

/** One setting: label and note on the left, the control on the right. Exported: the Plan usage section reuses it. */
export function SettingRow({ label, note, children }: SettingRowProps) {
  const id = useId()
  const ids = { labelId: `${id}-label`, noteId: `${id}-note` }
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span id={ids.labelId} className="settings-row-label">{label}</span>
        <span id={ids.noteId} className="settings-row-note">{note}</span>
      </div>
      {children(ids)}
    </div>
  )
}

interface SettingSwitchProps {
  label: string
  note: string
  checked: boolean
  disabled?: boolean
  onChange: (next: boolean) => void
}

/** A setting with an on/off switch. Exported: the Plan usage section reuses it. */
export function SettingSwitch({ label, note, checked, disabled, onChange }: SettingSwitchProps) {
  return (
    <SettingRow label={label} note={note}>
      {({ labelId, noteId }) => (
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={labelId}
          aria-describedby={noteId}
          disabled={disabled}
          className="settings-switch"
          onClick={() => onChange(!checked)}
        >
          <span className="switch-track" aria-hidden="true" />
        </button>
      )}
    </SettingRow>
  )
}

export function NotificationSettings() {
  const permission = usePermission()
  const [on, setOn] = useAlertsOn()
  const [question, setQuestion] = useAlertQuestion()
  const [permissionPrompt, setPermissionPrompt] = useAlertPermission()
  const [turnDone, setTurnDone] = useAlertTurnDone()
  const [waitSeconds, setWaitSeconds] = useAlertWait()
  const [sound, setSound] = useAlertSound()
  const [details, setDetails] = useAlertDetails()

  const active = on && permission === 'granted'
  const blocked = permission === 'denied' || permission === 'unsupported'

  // Turning on asks the browser first; the switch stays off when you do not allow.
  const changeMain = async (next: boolean) => {
    if (!next) {
      setOn(false)
      return
    }
    const result = permission === 'granted' ? permission : await requestPermission()
    setOn(result === 'granted')
  }

  return (
    <>
      <h2 className="settings-panel-title">Notifications</h2>
      <p className="settings-intro">A desktop notification when an agent needs you.</p>

      <SettingSwitch
        label="Desktop notifications"
        note={permissionNote(permission)}
        checked={active}
        disabled={blocked}
        onChange={(next) => void changeMain(next)}
      />

      <h3 className="settings-group-title">Types</h3>
      <SettingSwitch
        label="Question"
        note="The agent asks you a question."
        checked={question}
        disabled={!active}
        onChange={setQuestion}
      />
      <SettingSwitch
        label="Permission prompt"
        note="The agent waits for you to approve a tool or a plan."
        checked={permissionPrompt}
        disabled={!active}
        onChange={setPermissionPrompt}
      />
      <SettingSwitch
        label="Turn done"
        note="The agent finished its turn, and you did not open its page since."
        checked={turnDone}
        disabled={!active}
        onChange={setTurnDone}
      />

      <h3 className="settings-group-title">Behavior</h3>
      <SettingRow
        label="Wait before a notification"
        note="If the agent stops waiting in this time, for example because you answered in your own terminal, nothing is sent."
      >
        {({ labelId }) => (
          <div role="group" aria-labelledby={labelId} className="seg is-small settings-wait">
            {ALERT_WAIT_SECONDS.map((seconds) => (
              <button
                key={seconds}
                type="button"
                aria-pressed={waitSeconds === seconds}
                disabled={!active}
                onClick={() => setWaitSeconds(seconds)}
                className={cn('seg-option', waitSeconds === seconds && 'is-active')}
              >
                {seconds === 0 ? 'None' : `${seconds} s`}
              </button>
            ))}
          </div>
        )}
      </SettingRow>
      <SettingSwitch
        label="Sound"
        note="Play the system sound with each notification."
        checked={sound}
        disabled={!active}
        onChange={setSound}
      />
      <SettingSwitch
        label="Details"
        note="Show the command, the project and the profile. Turn this off when you share your screen."
        checked={details}
        disabled={!active}
        onChange={setDetails}
      />
    </>
  )
}
