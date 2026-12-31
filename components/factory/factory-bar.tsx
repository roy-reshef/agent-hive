'use client'

/**
 * Factory bar: the work item of a loop agent, in the top bar of its session page.
 *
 * WHAT: a factory sign, the item id (its title on hover), and where its plan
 * is. While the plan waits for you: its repositories (a clone or a new one is
 * marked) and an "Approve plan" button. After a click, AgentHive clones what
 * is missing, makes a worktree of each repository and tells the loop agent to
 * go on: the bar says "Making the worktrees…", then "Worktrees ready". When a
 * worktree failed: the reason, and a "Try again" button.
 * WHY on the session page: you read the plan in its transcript, right below.
 * WHY only from AgentHive: the gate reads the approval from the database, so
 * the loop agent cannot approve its own plan.
 */

import { useState } from 'react'
import { Factory } from 'lucide-react'
import { toolUrl } from '@/lib/agent-tools/client/api'
import type { AgentToolId } from '@/lib/agent-tools/types'
import type { FactoryItemView, FactoryRepoView } from '@/types/automation'

/**
 * A repository of a plan in words: its path, and "clone" or "new" when it is
 * not in the work folder yet.
 *
 * @param repo - The repository
 */
export function repoText(repo: Pick<FactoryRepoView, 'path' | 'kind'>): string {
  return repo.kind === 'existing' ? repo.path : `${repo.path} (${repo.kind})`
}

/**
 * The bar of one work item.
 *
 * @param toolId - Current tool
 * @param item   - The work item of the session's loop agent
 */
export function FactoryBar({ toolId, item }: { toolId: AgentToolId; item: FactoryItemView }) {
  const [busy, setBusy] = useState(false)
  // Approved here before the next live-agents poll says so.
  const [approved, setApproved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const approve = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(toolUrl(toolId, `/factory/items/${encodeURIComponent(item.id)}/approve-plan`), { method: 'POST' })
      const data = await res.json().catch(() => ({})) as { error?: string }
      if (res.ok) setApproved(true)
      else setError(data.error ?? 'Could not approve the plan')
    } catch {
      setError('The dashboard does not answer')
    }
    setBusy(false)
  }

  const plan = approved && item.plan === 'open' ? 'preparing' : item.plan
  const repos = item.repos.map(repoText).join(', ')
  const failed = item.repos.find((repo) => repo.error)
  return (
    <span className="factory-bar">
      <span className="factory-bar-item" title={item.title}>
        <Factory className="factory-bar-icon" aria-hidden="true" />
        {item.key}
      </span>
      {repos && plan !== 'ready' && <span className="factory-bar-repos" title="The repositories of the plan">{repos}</span>}
      {plan === 'open' && (
        <button type="button" className="btn factory-bar-approve" disabled={busy} onClick={() => void approve()}>
          {busy ? 'Approving…' : 'Approve plan'}
        </button>
      )}
      {plan === 'preparing' && <span className="factory-bar-state">Making the worktrees…</span>}
      {plan === 'ready' && <span className="factory-bar-state" title={repos}>Worktrees ready</span>}
      {plan === 'error' && failed && (
        <>
          <span className="factory-bar-error" role="alert">{failed.path}: {failed.error}</span>
          <button type="button" className="btn factory-bar-approve" disabled={busy} onClick={() => void approve()}>
            {busy ? 'Trying…' : 'Try again'}
          </button>
        </>
      )}
      {error && <span className="factory-bar-error" role="alert">{error}</span>}
    </span>
  )
}
