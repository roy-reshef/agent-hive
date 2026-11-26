// @vitest-environment jsdom

/**
 * Session cleanup settings section
 *
 * WHY: Save writes a profile's settings.json. Each profile must show its file
 * and value, Save must send only a valid change of that profile, a file
 * problem and the managed policy must show, and the index days must show.
 */

import '@testing-library/jest-dom/vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CleanupSettings } from '@/types/cleanup'

vi.mock('@/lib/agent-tools/client-hooks', () => ({ useAgentTool: () => ({ toolId: 'claude-code' }) }))

import { SessionCleanupSettings } from '@/components/settings/cleanup-settings'

const SETTINGS: CleanupSettings = {
  profiles: [
    { name: 'personal', settingsPath: '~/.claude-personal/settings.json', days: null },
    { name: 'default', settingsPath: '~/.claude/settings.json', days: 90, error: undefined },
  ],
  managedDays: null,
  claudeDefaultDays: 30,
  minDays: 1,
  maxDays: 3650,
  indexDays: 90,
  baseIndexDays: 30,
}

/** A fake BFF: GET gives the settings; PUT answers `put`. */
function stubFetch(settings: CleanupSettings, put: { status: number; body: unknown } = { status: 200, body: {} }) {
  const fetchSpy = vi.fn(async (_url: string, init?: RequestInit) =>
    init?.method === 'PUT' ? Response.json(put.body, { status: put.status }) : Response.json(settings))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

async function renderSection() {
  await act(async () => { render(<SessionCleanupSettings />) })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SessionCleanupSettings', () => {
  it('shows each profile with its file and value, and the index days', async () => {
    stubFetch(SETTINGS)
    await renderSection()
    expect(screen.getByText('~/.claude-personal/settings.json · not set (Claude Code default: 30 days)')).toBeInTheDocument()
    expect(screen.getByText('~/.claude/settings.json · 90 days')).toBeInTheDocument()
    expect(screen.getByText(/keeps sessions in its index for 90 days/)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('saves a valid change of one profile, and keeps Save off for no change or a bad value', async () => {
    const fetchSpy = stubFetch(SETTINGS)
    await renderSection()
    const field = screen.getByRole('textbox', { name: 'personal' })
    const save = screen.getAllByRole('button', { name: 'Save' })[0]
    expect(save).toBeDisabled()
    fireEvent.change(field, { target: { value: '0' } })
    expect(save).toBeDisabled()
    fireEvent.change(field, { target: { value: '365' } })
    await act(async () => { fireEvent.click(save) })
    const put = fetchSpy.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(put?.[0]).toBe('/api/agent-tools/claude-code/settings/cleanup/personal')
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({ days: 365 })
  })

  it('shows why a save failed, and the managed policy that wins', async () => {
    stubFetch({ ...SETTINGS, managedDays: 14 }, { status: 409, body: { error: 'The settings file is not valid JSON' } })
    await renderSection()
    expect(screen.getByText(/A managed policy sets cleanupPeriodDays to 14 days/)).toBeInTheDocument()
    fireEvent.change(screen.getByRole('textbox', { name: 'default' }), { target: { value: '' } })
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Save' })[1]) })
    expect(screen.getByText('The settings file is not valid JSON')).toBeInTheDocument()
  })
})
