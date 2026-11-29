// @vitest-environment jsdom

/**
 * Jobs tab tests
 *
 * WHY: the tab must list the jobs of every live session, say why a Cancel is
 * off, ask before it sends a stop request, and send only the job key.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BackgroundJob, LiveAgent } from '@/types/hive'

const control = vi.hoisted(() => ({ on: true }))

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', href: (route: string) => `/claude-code${route}` }),
}))
vi.mock('@/components/terminal/new-agent', () => ({ useNewAgentsAvailable: () => control.on }))

import { cancelBlocker, formatNextRun, jobRows, jobWhen, JobsTab } from '@/components/hive/jobs-tab'
import { useHiveFeed } from '@/components/hive/hive-feed'

const job = (over: Partial<BackgroundJob>): BackgroundJob => ({
  key: 'toolu_1', kind: 'bash', taskId: 'b1', label: 'make build', startedAt: '2026-11-18T08:00:00.000Z', ...over,
})

const agent = (over: Partial<LiveAgent>): LiveAgent => ({
  sessionId: 's1', project: '/work/app', name: 'build it', turns: 1, startedAt: null, updatedAt: null,
  state: 'waiting', stateSince: null, recentTools: [], skills: [], workers: 0, workerAgents: [],
  lastCompactionAt: null, outputTokensLastMinute: 0, backgroundJobs: 0, wakeAt: null, jobs: [],
  pane: { id: '%1', createdAt: null }, ...over,
})

describe('jobRows', () => {
  it('lists the jobs of every session, newest first', () => {
    const rows = jobRows([
      agent({ sessionId: 'a', jobs: [job({ key: 'old', startedAt: '2026-11-18T07:00:00.000Z' })] }),
      agent({ sessionId: 'b', jobs: [job({ key: 'new', startedAt: '2026-11-18T09:00:00.000Z' }), job({ key: 'none', startedAt: null })] }),
    ])
    expect(rows.map((row) => `${row.agent.sessionId}/${row.job.key}`)).toEqual(['b/new', 'a/old', 'b/none'])
  })
})

describe('cancelBlocker', () => {
  it('says why Cancel is off: no terminal control, no agenthive pane', () => {
    expect(cancelBlocker({ agent: agent({}), job: job({}) }, true)).toBeNull()
    expect(cancelBlocker({ agent: agent({}), job: job({}) }, false)).toContain('agenthive serve')
    expect(cancelBlocker({ agent: agent({ pane: undefined }), job: job({}) }, true)).toContain('agenthive tmux')
    // The loop has no id; ScheduleWakeup stops it.
    expect(cancelBlocker({ agent: agent({}), job: job({ kind: 'loop', taskId: undefined }) }, true)).toBeNull()
  })
})

describe('jobWhen', () => {
  it('says how each kind runs, without the time of the Next run column', () => {
    expect(jobWhen(job({}))).toBe('runs now')
    expect(jobWhen(job({ kind: 'cron', schedule: '7 * * * *', recurring: true, nextRunAt: new Date(2026, 10, 18, 10, 7).toISOString() })))
      .toBe('every 7 * * * *')
    expect(jobWhen(job({ kind: 'cron', schedule: '30 14 18 11 *', recurring: false, nextRunAt: new Date(2026, 10, 18, 14, 30).toISOString() })))
      .toBe('once')
    expect(jobWhen(job({ kind: 'cron', schedule: '*/5 * * * *', recurring: false }))).toBe('once: */5 * * * *')
    expect(jobWhen(job({ kind: 'loop', nextRunAt: new Date(2026, 10, 18, 9, 5).toISOString() }))).toBe('wake-up')
  })
})

describe('formatNextRun', () => {
  const now = new Date(2026, 10, 18, 9, 30).getTime()
  it('gives the time for today, and the date and time for another day', () => {
    expect(formatNextRun(new Date(2026, 10, 18, 23, 55).toISOString(), now)).toBe('23:55')
    expect(formatNextRun(new Date(2026, 10, 19, 0, 55).toISOString(), now)).toBe('Nov 19 00:55')
    expect(formatNextRun(new Date(2026, 11, 2, 9, 0).toISOString(), now)).toBe('Dec 2 09:00')
  })
})

describe('JobsTab', () => {
  const fetchSpy = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>()

  beforeEach(() => {
    control.on = true
    vi.stubGlobal('fetch', fetchSpy)
  })
  afterEach(() => {
    cleanup()
    fetchSpy.mockReset()
    vi.unstubAllGlobals()
    useHiveFeed.setState({ agents: [], error: null, generatedAt: null })
  })

  it('says when nothing runs', () => {
    useHiveFeed.setState({ agents: [agent({})] })
    render(<JobsTab />)
    expect(screen.getByText('No background jobs, crons or /loop wake-ups run now.')).toBeTruthy()
  })

  it('shows each job with its session link, and turns Cancel off for a session outside agenthive tmux', () => {
    useHiveFeed.setState({ agents: [
      agent({ sessionId: 's1', jobs: [job({})] }),
      agent({ sessionId: 's2', name: 'ide work', pane: undefined, jobs: [job({ key: 'toolu_2', kind: 'cron', taskId: 'c1', label: 'check', schedule: '7 * * * *', recurring: true })] }),
    ] })
    render(<JobsTab />)
    expect(screen.getByText('make build')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'build it' }).getAttribute('href')).toBe('/claude-code/sessions/s1')
    const [first, second] = screen.getAllByRole('button', { name: 'Cancel' }) as HTMLButtonElement[]
    expect(first.disabled).toBe(false)
    expect(second.disabled).toBe(true)
  })

  it('shows when a cron last ran and runs next, between Started and When, and nothing for a job that runs once', () => {
    useHiveFeed.setState({ generatedAt: new Date(2026, 10, 18, 9, 30).toISOString(), agents: [agent({ jobs: [
      job({}),
      job({ key: 'toolu_2', kind: 'cron', taskId: 'c1', label: 'check', schedule: '7 * * * *', recurring: true,
        lastRunAt: new Date(2026, 10, 18, 9, 7).toISOString(), nextRunAt: new Date(2026, 10, 18, 10, 7).toISOString() }),
      job({ key: 'toolu_3', kind: 'cron', taskId: 'c2', label: 'remind', schedule: '30 14 19 11 *', recurring: false,
        nextRunAt: new Date(2026, 10, 19, 14, 30).toISOString() }),
    ] })] })
    render(<JobsTab />)
    expect(screen.getAllByRole('columnheader').map((th) => th.textContent).slice(3, 7)).toEqual(['Started', 'Last run', 'Next run', 'When'])
    const cells = (label: string) => [...screen.getByText(label).closest('tr')!.querySelectorAll('td')].map((td) => td.textContent)
    expect(cells('check').slice(4, 7)).toEqual(['09:07', '10:07', 'every 7 * * * *'])
    expect(cells('remind').slice(4, 7)).toEqual(['', 'Nov 19 14:30', 'once'])
    expect(cells('make build').slice(4, 7)).toEqual(['', '', 'runs now'])
  })

  it('asks first, then sends only the job key and says the stop was sent', async () => {
    fetchSpy.mockResolvedValue(Response.json({ sent: true }))
    useHiveFeed.setState({ agents: [agent({ sessionId: 's 1', jobs: [job({})] })] })
    render(<JobsTab />)

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep' }))
    expect(fetchSpy).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByText('Stop sent')).toBeTruthy())
    const [url, init] = fetchSpy.mock.calls[0]
    expect(url).toBe('/api/agent-tools/claude-code/sessions/s%201/jobs/cancel')
    expect(JSON.parse(String(init?.body))).toEqual({ key: 'toolu_1' })
  })

  it("shows ingest's reason and offers Cancel again", async () => {
    fetchSpy.mockResolvedValue(Response.json({ error: 'The prompt box of this session has text.' }, { status: 409 }))
    useHiveFeed.setState({ agents: [agent({ jobs: [job({})] })] })
    render(<JobsTab />)

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('The prompt box of this session has text.'))
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
  })
})
