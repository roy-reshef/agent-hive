'use client'

/**
 * The Jobs tab of the bottom panel: the background jobs, crons and /loop
 * wake-ups that still run in the live sessions, each with a Cancel button.
 *
 * WHAT: reads the shared hive feed, so it adds no poll. Last run: when a cron
 * or the /loop last ran; empty before its first run and for the other jobs,
 * which run once. Cancel asks first;
 * then the BFF has ingest type a stop request into the session's tmux pane
 * and press Enter. The row says "Stop sent" until a feed snapshot no longer
 * has the job.
 * WHY a confirm step: the stop request costs the session one model turn.
 * WHY Cancel only for agenthive tmux sessions: ingest can type only into a
 * pane it knows. Jobs live inside the claude process, so there is no other way.
 */

import { useState } from 'react'
import Link from 'next/link'
import { useAgentTool } from '@/lib/agent-tools/client-hooks'
import { formatClock } from '@/components/shell/header-clock'
import { useNewAgentsAvailable } from '@/components/terminal/new-agent'
import type { BackgroundJob, JobKind, LiveAgent } from '@/types/hive'
import type { CancelJobResponse } from '@/types/terminal'
import { useHiveFeed } from './hive-feed'
import { agentLabel } from './hive-model'
import { toolUrl } from '@/lib/agent-tools/client/api'

/** One row of the tab: a job and the live session it runs in. */
export interface JobRow {
  agent: LiveAgent
  job: BackgroundJob
}

const KIND_LABEL: Record<JobKind, string> = { bash: 'Bash', monitor: 'Monitor', agent: 'Agent', cron: 'Cron', loop: '/loop' }

/**
 * The rows of every live session, newest job first.
 *
 * @param agents - The live agents of the hive feed
 */
export function jobRows(agents: LiveAgent[]): JobRow[] {
  return agents
    .flatMap((agent) => agent.jobs.map((job) => ({ agent, job })))
    .sort((a, b) => (b.job.startedAt ?? '').localeCompare(a.job.startedAt ?? ''))
}

/**
 * Why Cancel is off for a row, or null when it is on.
 *
 * @param row       - The job and its session
 * @param controlOn - True when the dashboard has terminal control (agenthive serve)
 */
export function cancelBlocker({ agent }: JobRow, controlOn: boolean): string | null {
  if (!controlOn) return 'Cancel needs terminal control: start the dashboard with agenthive serve'
  if (!agent.pane) return 'This session does not run in agenthive tmux, so the dashboard cannot type into it'
  return null
}

/**
 * When the job runs: now, on its cron schedule, or at its next wake-up.
 *
 * @param job - The job
 */
export function jobWhen(job: BackgroundJob): string {
  const at = job.nextRunAt ? formatClock(new Date(job.nextRunAt)) : ''
  if (job.kind === 'loop') return `wakes at ${at}`
  if (job.kind === 'cron') return job.recurring ? `every ${job.schedule}` : `once${at ? ` at ${at}` : `: ${job.schedule}`}`
  return 'runs now'
}

/**
 * Ask the BFF to have the session's claude stop one job.
 *
 * @param toolId    - Current tool
 * @param sessionId - The session
 * @param key       - The job key
 * @returns ok, or the reason nothing was sent
 */
export async function requestCancelJob(
  toolId: string,
  sessionId: string,
  key: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(
      toolUrl(toolId, `/sessions/${encodeURIComponent(sessionId)}/jobs/cancel`),
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) },
    )
    const data = await res.json().catch(() => ({})) as Partial<CancelJobResponse> & { error?: string }
    if (res.ok && data.sent) return { ok: true }
    return { ok: false, error: data.error ?? 'Could not cancel the job' }
  } catch {
    return { ok: false, error: 'The dashboard does not answer' }
  }
}

/** Where a row's Cancel is: not asked, asking, sending, sent, or refused with a reason. */
type CancelState = 'confirm' | 'sending' | 'sent' | { error: string }

/** The Jobs tab content. */
export function JobsTab() {
  const { toolId, href } = useAgentTool()
  const agents = useHiveFeed((s) => s.agents)
  const error = useHiveFeed((s) => s.error)
  const controlOn = useNewAgentsAvailable(toolId)
  const [cancels, setCancels] = useState<Record<string, CancelState>>({})
  const rows = jobRows(agents)

  const setState = (id: string, state: CancelState | null) =>
    setCancels((prev) => {
      const next = { ...prev }
      if (state === null) delete next[id]
      else next[id] = state
      return next
    })

  const send = async (id: string, { agent, job }: JobRow) => {
    setState(id, 'sending')
    const result = await requestCancelJob(toolId, agent.sessionId, job.key)
    setState(id, result.ok ? 'sent' : { error: result.error })
  }

  if (rows.length === 0) {
    return <div className="hive-panel-message">{error ?? 'No background jobs, crons or /loop wake-ups run now.'}</div>
  }

  return (
    <div className="hive-jobs">
      <table className="hive-jobs-table">
        <thead>
          <tr>
            <th>Kind</th>
            <th>Job</th>
            <th>Session</th>
            <th>Started</th>
            <th>Last run</th>
            <th>When</th>
            <th aria-label="Cancel" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const { agent, job } = row
            const id = `${agent.sessionId}/${job.key}`
            const state = cancels[id]
            const blocker = cancelBlocker(row, controlOn)
            return (
              <tr key={id}>
                <td><span className="chip">{KIND_LABEL[job.kind]}</span></td>
                <td className="hive-jobs-label" title={job.taskId ? `${job.label}\nid ${job.taskId}` : job.label}>{job.label}</td>
                <td className="hive-jobs-session">
                  <Link href={href(`/sessions/${encodeURIComponent(agent.sessionId)}`)}>{agentLabel(agent)}</Link>
                </td>
                <td className="num">{job.startedAt ? formatClock(new Date(job.startedAt)) : ''}</td>
                <td className="num">{job.lastRunAt ? formatClock(new Date(job.lastRunAt)) : ''}</td>
                <td className="hive-jobs-when">{jobWhen(job)}</td>
                <td className="hive-jobs-action">
                  <div className="hive-jobs-action-row">
                    {state === 'confirm' ? (
                      <>
                        <span>Send a stop request to this session?</span>
                        <button type="button" className="btn hive-jobs-btn" onClick={() => setState(id, null)}>Keep</button>
                        <button type="button" className="btn hive-jobs-btn is-danger" onClick={() => void send(id, row)}>Send</button>
                      </>
                    ) : state === 'sending' ? (
                      <span>Sending…</span>
                    ) : state === 'sent' ? (
                      <span className="hive-jobs-sent" title="claude got the stop request; the row goes when the job ends">Stop sent</span>
                    ) : (
                      <>
                        {state && <span className="hive-jobs-error" role="alert">{state.error}</span>}
                        <button
                          type="button"
                          className="btn hive-jobs-btn"
                          disabled={blocker !== null}
                          title={blocker ?? 'Ask the session to stop this job'}
                          onClick={() => setState(id, 'confirm')}
                        >
                          Cancel
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
