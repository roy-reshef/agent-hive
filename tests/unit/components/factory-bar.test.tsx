// @vitest-environment jsdom

/**
 * Factory bar tests
 *
 * WHY: the button is how you let the coder of a work item start. It must show
 * only while the plan waits for you, send the approval, and say when the loop
 * agent could not be told, so you tell it yourself.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FactoryBar } from '@/components/factory/factory-bar'
import type { FactoryItemView } from '@/types/automation'

const item = (plan: FactoryItemView['plan']): FactoryItemView => ({ id: 'RES-1-ab12', key: 'RES-1', title: 'Add a button', plan })

/** A fake BFF that answers the approval. */
function stubApprove(status: number, body: unknown) {
  const fetchSpy = vi.fn(async () => Response.json(body, { status }))
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('FactoryBar', () => {
  it('shows the item id with its title, and no button when the approval is off or done', () => {
    const { rerender } = render(<FactoryBar toolId="claude-code" item={item('off')} />)
    expect(screen.getByText('RES-1')).toHaveAttribute('title', 'Add a button')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    rerender(<FactoryBar toolId="claude-code" item={item('approved')} />)
    expect(screen.getByText('Plan approved')).toBeInTheDocument()
  })

  it('approves the plan, then shows it approved', async () => {
    const fetchSpy = stubApprove(200, { told: true })
    render(<FactoryBar toolId="claude-code" item={item('open')} />)
    fireEvent.click(screen.getByRole('button', { name: 'Approve plan' }))
    expect(await screen.findByText('Plan approved')).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledWith('/api/agent-tools/claude-code/factory/items/RES-1-ab12/approve-plan', { method: 'POST' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says when the loop agent was not told, and when the approval failed', async () => {
    stubApprove(200, { told: false, error: 'The prompt box of this session has text.' })
    render(<FactoryBar toolId="claude-code" item={item('open')} />)
    fireEvent.click(screen.getByRole('button', { name: 'Approve plan' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Plan approved, but the loop agent was not told: The prompt box of this session has text.')
    cleanup()

    stubApprove(404, { error: 'Unknown work item' })
    render(<FactoryBar toolId="claude-code" item={item('open')} />)
    fireEvent.click(screen.getByRole('button', { name: 'Approve plan' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Unknown work item'))
    expect(screen.getByRole('button', { name: 'Approve plan' })).toBeEnabled()
  })
})
