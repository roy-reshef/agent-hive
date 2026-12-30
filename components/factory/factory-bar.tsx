'use client'

/**
 * Factory bar: the work item of a loop agent, in the top bar of its session page.
 *
 * WHAT: a factory sign, the item id (its title on hover), and while the
 * coder waits for you, an "Approve plan" button. After a click the gate lets
 * the coder start, and AgentHive tells the loop agent to go on. When it could
 * not tell it (you were typing in its prompt box, say), the bar says why: the
 * approval holds, so you tell the loop agent yourself, or click again.
 * WHY on the session page: you read the plan in its transcript, right below.
 * WHY only from AgentHive: the gate reads the approval from the database, so
 * the loop agent cannot approve its own plan.
 */

import { useState } from 'react'
import { Factory } from 'lucide-react'
import { toolUrl } from '@/lib/agent-tools/client/api'
import type { AgentToolId } from '@/lib/agent-tools/types'
import type { ApprovePlanResponse, FactoryItemView } from '@/types/automation'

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
      const data = await res.json().catch(() => ({})) as Partial<ApprovePlanResponse> & { error?: string }
      if (res.ok) {
        setApproved(true)
        if (!data.told) setError(`Plan approved, but the loop agent was not told: ${data.error ?? 'no reason given'}`)
      } else {
        setError(data.error ?? 'Could not approve the plan')
      }
    } catch {
      setError('The dashboard does not answer')
    }
    setBusy(false)
  }

  const plan = approved && item.plan === 'open' ? 'approved' : item.plan
  return (
    <span className="factory-bar">
      <span className="factory-bar-item" title={item.title}>
        <Factory className="factory-bar-icon" aria-hidden="true" />
        {item.key}
      </span>
      {plan === 'open' && (
        <button type="button" className="btn factory-bar-approve" disabled={busy} onClick={() => void approve()}>
          {busy ? 'Approving…' : 'Approve plan'}
        </button>
      )}
      {plan === 'approved' && <span className="factory-bar-state">Plan approved</span>}
      {error && <span className="factory-bar-error" role="alert">{error}</span>}
    </span>
  )
}
