// @vitest-environment jsdom

/**
 * Automation settings section
 *
 * WHY: these values steer agents that run with no one watching. The page must
 * show each group of the chosen profile, save a switch at once and a number
 * only when it is valid, reset a value, warn about a limit above its default,
 * show ingest's reason, and stay read-only without terminal control.
 */

import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutomationSetting, AutomationSettings as Data } from '@/types/automation'

let controlOn = true
vi.mock('@/lib/agent-tools/client-hooks', () => ({ useAgentTool: () => ({ toolId: 'claude-code' }) }))
vi.mock('@/lib/profiles/use-profile-names', () => ({ useProfileNames: () => ['personal', 'work'] }))
vi.mock('@/components/terminal/new-agent', () => ({ useNewAgentsAvailable: () => controlOn }))

import { AutomationSettings } from '@/components/settings/automation-settings'

const SETTINGS: AutomationSetting[] = [
  { key: 'enabled', group: 'Loop', label: 'Automation', note: 'Run it.', kind: 'switch', default: false, value: false },
  { key: 'work.prompt', group: 'Work agent', label: 'Prompt', note: 'Where.', kind: 'prompt', default: '', value: 'Look at X', agent: true },
  { key: 'plan.model', group: 'Plan', label: 'Model', note: 'Model.', kind: 'model', default: '', value: '', choices: ['', 'haiku'], agent: true },
  { key: 'limits.pipelines', group: 'Limits', label: 'Pipelines at once', note: 'Max.', kind: 'number', default: 2, value: 4, min: 1, max: 10, guard: true },
  {
    key: 'code.permissionMode', group: 'Code', label: 'Permission mode', note: 'Mode.', kind: 'mode', default: 'acceptEdits', agent: true,
    value: 'bypassPermissions', choices: ['acceptEdits', 'bypassPermissions'], warnings: { bypassPermissions: 'Every tool runs with no check.' },
  },
  {
    key: 'code.allowedTools', group: 'Code', label: 'Allowed tools', note: 'Tools.', kind: 'tools', default: 'Read', value: 'Read', agent: true,
    inactiveWhen: { key: 'code.permissionMode', value: 'bypassPermissions', reason: 'Not used: the permission mode allows all tools.' },
  },
]

/** A fake BFF: GET gives the profile's settings; PUT and DELETE answer `change`. */
function stubFetch(change: (url: string, init: RequestInit) => { status: number; body: unknown }) {
  const fetchSpy = vi.fn(async (url: string, init?: RequestInit) => {
    if (!init?.method || init.method === 'GET') {
      const profile = decodeURIComponent(url.split('/').at(-1) ?? '')
      return Response.json({ profile, settings: profile === 'work' ? SETTINGS.slice(0, 1) : SETTINGS } satisfies Data)
    }
    const answer = change(url, init)
    return Response.json(answer.body, { status: answer.status })
  })
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

const changes = (spy: ReturnType<typeof stubFetch>) => spy.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET')

async function renderSection() {
  await act(async () => { render(<AutomationSettings />) })
}

beforeEach(() => { controlOn = true })

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('AutomationSettings', () => {
  it('shows each group of the first profile, its values, and the warning of a limit above its default', async () => {
    stubFetch(() => ({ status: 200, body: {} }))
    await renderSection()
    expect(screen.getByRole('button', { name: 'personal', pressed: true })).toBeInTheDocument()
    for (const group of ['Loop', 'Limits', 'Agents']) expect(screen.getByRole('heading', { name: group })).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toHaveValue('Look at X')
    expect(screen.getByRole('combobox', { name: 'Model' })).toHaveDisplayValue("Profile's model")
    expect(screen.getByRole('textbox', { name: 'Pipelines at once' })).toHaveValue('4')
    expect(screen.getByText('Above the default of 2')).toBeInTheDocument()
    expect(screen.queryByText(/only with terminal control/)).not.toBeInTheDocument()
  })

  it('shows the agents last, each closed, with the count of its warnings on its title, and opens one on a click', async () => {
    stubFetch(() => ({ status: 200, body: {} }))
    await renderSection()
    const agents = within(screen.getByRole('region', { name: 'Agents' }))
    const parts = [...document.querySelectorAll('details.settings-agent')] as HTMLDetailsElement[]
    expect(parts.map((part) => part.querySelector('summary')?.textContent)).toEqual(['Work agent', 'Plan', 'Code1 warning'])
    expect(parts.every((part) => !part.open)).toBe(true)
    expect(agents.getByRole('textbox', { name: 'Prompt' }).closest('details')).toBe(parts[0])
    expect(document.querySelectorAll('section')[2]).toBe(screen.getByRole('region', { name: 'Agents' }))
    await act(async () => { fireEvent.click(agents.getByText('Plan')) })
    expect(parts[1].open).toBe(true)
  })

  it('shows the label and the warning of the choice that allows all tools', async () => {
    stubFetch(() => ({ status: 200, body: {} }))
    await renderSection()
    expect(screen.getByRole('combobox', { name: 'Permission mode' })).toHaveDisplayValue('Allow all tools, no checks (bypassPermissions)')
    expect(screen.getByText('Every tool runs with no check.')).toBeInTheDocument()
  })

  it('disables the allowed tools while the stage allows all tools, and enables them after another mode', async () => {
    stubFetch(() => ({ status: 200, body: { ...SETTINGS[4], value: 'acceptEdits' } }))
    await renderSection()
    expect(screen.getByRole('textbox', { name: 'Allowed tools' })).toBeDisabled()
    expect(screen.getByText('Not used: the permission mode allows all tools.')).toBeInTheDocument()
    await act(async () => { fireEvent.change(screen.getByRole('combobox', { name: 'Permission mode' }), { target: { value: 'acceptEdits' } }) })
    expect(screen.getByRole('textbox', { name: 'Allowed tools' })).toBeEnabled()
    expect(screen.queryByText('Not used: the permission mode allows all tools.')).not.toBeInTheDocument()
  })

  it('saves a switch at once, and shows the stored value', async () => {
    const spy = stubFetch(() => ({ status: 200, body: { ...SETTINGS[0], value: true } }))
    await renderSection()
    await act(async () => { fireEvent.click(screen.getByRole('switch', { name: 'Automation' })) })
    const [url, init] = changes(spy)[0]
    expect(url).toBe('/api/agent-tools/claude-code/automation/settings/personal/enabled')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual({ value: true })
    expect(screen.getByRole('switch', { name: 'Automation' })).toHaveAttribute('aria-checked', 'true')
  })

  it('keeps Save off for a number that is not valid or not changed, and saves a valid one', async () => {
    const spy = stubFetch(() => ({ status: 200, body: { ...SETTINGS[3], value: 3 } }))
    await renderSection()
    const row = screen.getByRole('textbox', { name: 'Pipelines at once' }).closest('.settings-row') as HTMLElement
    const save = within(row).getByRole('button', { name: 'Save' })
    expect(save).toBeDisabled()
    fireEvent.change(within(row).getByRole('textbox'), { target: { value: '11' } })
    expect(save).toBeDisabled()
    fireEvent.change(within(row).getByRole('textbox'), { target: { value: '3' } })
    await act(async () => { fireEvent.click(save) })
    expect(JSON.parse(String(changes(spy)[0][1]?.body))).toEqual({ value: 3 })
    expect(screen.getByRole('textbox', { name: 'Pipelines at once' })).toHaveValue('3')
  })

  it('resets a changed value with DELETE', async () => {
    const spy = stubFetch(() => ({ status: 200, body: { ...SETTINGS[3], value: 2 } }))
    await renderSection()
    const row = screen.getByRole('textbox', { name: 'Pipelines at once' }).closest('.settings-row') as HTMLElement
    await act(async () => { fireEvent.click(within(row).getByRole('button', { name: 'Reset to default' })) })
    const [url, init] = changes(spy)[0]
    expect(url).toBe('/api/agent-tools/claude-code/automation/settings/personal/limits.pipelines')
    expect(init?.method).toBe('DELETE')
    expect(screen.queryByText('Above the default of 2')).not.toBeInTheDocument()
  })

  it("shows ingest's reason when a save fails", async () => {
    stubFetch(() => ({ status: 403, body: { error: 'Automation needs terminal control: start the dashboard with agenthive serve' } }))
    await renderSection()
    await act(async () => { fireEvent.change(screen.getByRole('combobox', { name: 'Model' }), { target: { value: 'haiku' } }) })
    expect(screen.getByRole('alert')).toHaveTextContent('Automation needs terminal control')
  })

  it('loads the settings of another profile', async () => {
    stubFetch(() => ({ status: 200, body: {} }))
    await renderSection()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'work' })) })
    expect(screen.getByRole('button', { name: 'work', pressed: true })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Agents' })).not.toBeInTheDocument()
  })

  it('is read-only without terminal control', async () => {
    controlOn = false
    stubFetch(() => ({ status: 200, body: {} }))
    await renderSection()
    expect(screen.getByText(/only with terminal control/)).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Automation' })).toBeDisabled()
    expect(screen.getByRole('textbox', { name: 'Prompt' })).toBeDisabled()
    expect(screen.getByRole('combobox', { name: 'Model' })).toBeDisabled()
  })
})
