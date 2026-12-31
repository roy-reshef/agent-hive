'use client'

/**
 * Factory bar: the work item of a loop agent, in the top bar of its session page.
 *
 * WHAT: a factory sign, the item id (its title on hover), and where its plan
 * is. While the plan waits for you: its repositories (a clone or a new one is
 * marked, and the check command of each) and an "Approve plan" button. After
 * a click, AgentHive clones what is missing, makes a worktree of each
 * repository and tells the loop agent to go on: the bar says "Making the
 * worktrees…", then "Worktrees ready". When a worktree failed: the reason,
 * and a "Try again" button. Then the rounds of the loops (plan critic, code
 * critic, checks that failed in a row), and the rules that the lessons of the
 * item propose, each with Approve and Reject.
 * WHY on the session page: you read the plan and the report in its
 * transcript, right below.
 * WHY only from AgentHive: the gate reads the approval from the database, so
 * the loop agent cannot approve its own plan, and a rule reaches later
 * prompts only after you approve it.
 */

import { useState } from 'react'
import { Factory } from 'lucide-react'
import { toolUrl } from '@/lib/agent-tools/client/api'
import type { AgentToolId } from '@/lib/agent-tools/types'
import type { FactoryItemView, FactoryRepoView, FactoryRuleView } from '@/types/automation'

/**
 * A repository of a plan in words: its path, "clone" or "new" when it is not
 * in the work folder yet, and its check command.
 *
 * @param repo - The repository
 */
export function repoText(repo: Pick<FactoryRepoView, 'path' | 'kind' | 'check'>): string {
  const marks = [...(repo.kind === 'existing' ? [] : [repo.kind]), ...(repo.check ? [`check: ${repo.check}`] : [])]
  return marks.length > 0 ? `${repo.path} (${marks.join('; ')})` : repo.path
}

/**
 * The rounds of the loops of an item in words, or '' before the first round.
 *
 * @param loops - The rounds, as the gate counted them
 */
export function loopsText(loops: FactoryItemView['loops']): string {
  return [
    loops.planCritic > 0 ? `plan critic ${loops.planCritic}` : '',
    loops.codeCritic > 0 ? `code critic ${loops.codeCritic}` : '',
    loops.checkFails > 0 ? `checks failed ${loops.checkFails} in a row` : '',
  ].filter(Boolean).join(' · ')
}

/**
 * Post a request of the bar to the BFF.
 *
 * @param url      - The BFF route
 * @param fallback - The reason when the answer gives none
 * @param body     - The request body, if any
 * @returns null when it worked, else the reason
 */
async function postAction(url: string, fallback: string, body?: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, body === undefined ? { method: 'POST' } : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (res.ok) return null
    const data = await res.json().catch(() => ({})) as { error?: string }
    return data.error ?? fallback
  } catch {
    return 'The dashboard does not answer'
  }
}

/**
 * The rules that the lessons of an item propose, in a part you open.
 *
 * WHY Approve and Reject for each rule: a rule goes into the prompt of its
 * agent in every later item, so you decide on each one.
 */
function FactoryRules({ toolId, itemId, rules }: { toolId: AgentToolId; itemId: string; rules: FactoryRuleView[] }) {
  // Decided here before the next live-agents poll leaves them out.
  const [done, setDone] = useState<number[]>([])
  const [busy, setBusy] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const shown = rules.filter((rule) => !done.includes(rule.id))
  if (shown.length === 0) return null

  const decide = async (rule: FactoryRuleView, decision: 'approve' | 'reject') => {
    setBusy(rule.id)
    setError(null)
    const reason = await postAction(toolUrl(toolId, `/factory/items/${encodeURIComponent(itemId)}/rules/${rule.id}`), 'Could not save the decision', { decision })
    if (reason) setError(reason)
    else setDone((ids) => [...ids, rule.id])
    setBusy(null)
  }

  return (
    <details className="factory-rules">
      <summary className="btn factory-bar-approve">{shown.length === 1 ? '1 proposed rule' : `${shown.length} proposed rules`}</summary>
      <div className="factory-rules-panel">
        <p className="factory-rules-note">An approved rule goes below the prompt of its agent in every later work item (Settings &gt; Automation &gt; Agents).</p>
        <ul className="factory-rules-list">
          {shown.map((rule) => (
            <li key={rule.id} className="factory-rule">
              <span className="factory-rule-agent">{rule.agent}</span>
              <span className="factory-rule-text">{rule.rule}</span>
              <span className="factory-rule-buttons">
                <button type="button" className="btn" disabled={busy !== null} onClick={() => void decide(rule, 'approve')}>Approve</button>
                <button type="button" className="btn" disabled={busy !== null} onClick={() => void decide(rule, 'reject')}>Reject</button>
              </span>
            </li>
          ))}
        </ul>
        {error && <p className="factory-bar-error" role="alert">{error}</p>}
      </div>
    </details>
  )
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
    const reason = await postAction(toolUrl(toolId, `/factory/items/${encodeURIComponent(item.id)}/approve-plan`), 'Could not approve the plan')
    if (reason) setError(reason)
    else setApproved(true)
    setBusy(false)
  }

  const plan = approved && item.plan === 'open' ? 'preparing' : item.plan
  const repos = item.repos.map(repoText).join(', ')
  const failed = item.repos.find((repo) => repo.error)
  const loops = loopsText(item.loops)
  return (
    <span className="factory-bar">
      <span className="factory-bar-item" title={item.title}>
        <Factory className="factory-bar-icon" aria-hidden="true" />
        {item.key}
      </span>
      {repos && plan !== 'ready' && <span className="factory-bar-repos" title={repos}>{repos}</span>}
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
      {loops && <span className="factory-bar-state" title="The rounds of the loops of this item, as AgentHive counted them">{loops}</span>}
      <FactoryRules toolId={toolId} itemId={item.id} rules={item.rules} />
      {error && <span className="factory-bar-error" role="alert">{error}</span>}
    </span>
  )
}
