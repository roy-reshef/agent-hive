// @vitest-environment jsdom

/**
 * Factory bar tests
 *
 * WHY: the button is how you let AgentHive clone and make the worktrees of a
 * work item, and so let its coder start. You must see the repositories of the
 * plan before you approve it. The button must show only while the plan waits
 * for you or after a failed worktree, and the bar must say where the
 * worktrees are.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FactoryBar, repoText } from '@/components/factory/factory-bar'
import type { FactoryItemView } from '@/types/automation'

const REPOS: FactoryItemView['repos'] = [
  { path: 'app', kind: 'existing', ready: false },
  { path: 'web', kind: 'clone', ready: false },
]
const item = (plan: FactoryItemView['plan'], repos = REPOS): FactoryItemView => ({ id: 'RES-1-ab12', key: 'RES-1', title: 'Add a button', plan, repos })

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

describe('repoText', () => {
  it('marks a repository to clone or to make', () => {
    expect(repoText({ path: 'app', kind: 'existing' })).toBe('app')
    expect(repoText({ path: 'web', kind: 'clone' })).toBe('web (clone)')
    expect(repoText({ path: 'tools', kind: 'new' })).toBe('tools (new)')
  })
})

describe('FactoryBar', () => {
  it('shows the item id with its title, and no button before the plan or after the worktrees', () => {
    const { rerender } = render(<FactoryBar toolId="claude-code" item={item('none', [])} />)
    expect(screen.getByText('RES-1')).toHaveAttribute('title', 'Add a button')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    rerender(<FactoryBar toolId="claude-code" item={item('preparing')} />)
    expect(screen.getByText('Making the worktrees…')).toBeInTheDocument()
    rerender(<FactoryBar toolId="claude-code" item={item('ready')} />)
    expect(screen.getByText('Worktrees ready')).toHaveAttribute('title', 'app, web (clone)')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows the repositories of the plan, approves it, then says it makes the worktrees', async () => {
    const fetchSpy = stubApprove(200, { started: true })
    render(<FactoryBar toolId="claude-code" item={item('open')} />)
    expect(screen.getByText('app, web (clone)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Approve plan' }))
    expect(await screen.findByText('Making the worktrees…')).toBeInTheDocument()
    expect(fetchSpy).toHaveBeenCalledWith('/api/agent-tools/claude-code/factory/items/RES-1-ab12/approve-plan', { method: 'POST' })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says why a worktree failed, and tries again', async () => {
    const fetchSpy = stubApprove(200, { started: true })
    render(<FactoryBar toolId="claude-code" item={item('error', [{ path: 'web', kind: 'clone', ready: false, error: 'Permission denied (publickey).' }])} />)
    expect(screen.getByRole('alert')).toHaveTextContent('web: Permission denied (publickey).')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1))
  })

  it('says when the approval failed, and keeps the button', async () => {
    stubApprove(409, { error: 'The plan of this item has no Repositories list yet.' })
    render(<FactoryBar toolId="claude-code" item={item('open')} />)
    fireEvent.click(screen.getByRole('button', { name: 'Approve plan' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('no Repositories list yet'))
    expect(screen.getByRole('button', { name: 'Approve plan' })).toBeEnabled()
  })
})
