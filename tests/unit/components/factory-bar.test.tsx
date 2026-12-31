// @vitest-environment jsdom

/**
 * Factory bar tests
 *
 * WHY: the button is how you let AgentHive clone and make the worktrees of a
 * work item, and so let its coder start. You must see the repositories of the
 * plan and their checks before you approve it. The button must show only
 * while the plan waits for you or after a failed worktree, and the bar must
 * say where the worktrees are, how many rounds each loop ran, and which rules
 * the lessons propose, each with Approve and Reject.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FactoryBar, loopsText, repoText } from '@/components/factory/factory-bar'
import type { FactoryItemView } from '@/types/automation'

const REPOS: FactoryItemView['repos'] = [
  { path: 'app', kind: 'existing', ready: false },
  { path: 'web', kind: 'clone', ready: false },
]
const NO_LOOPS = { planCritic: 0, codeCritic: 0, checkFails: 0 }
const item = (plan: FactoryItemView['plan'], repos = REPOS, over: Partial<FactoryItemView> = {}): FactoryItemView => ({
  id: 'RES-1-ab12', key: 'RES-1', title: 'Add a button', plan, repos, rules: [], loops: NO_LOOPS, ...over,
})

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
  it('marks a repository to clone or to make, and gives its check', () => {
    expect(repoText({ path: 'app', kind: 'existing' })).toBe('app')
    expect(repoText({ path: 'web', kind: 'clone' })).toBe('web (clone)')
    expect(repoText({ path: 'tools', kind: 'new' })).toBe('tools (new)')
    expect(repoText({ path: 'app', kind: 'existing', check: 'make check' })).toBe('app (check: make check)')
    expect(repoText({ path: 'web', kind: 'clone', check: 'pnpm test' })).toBe('web (clone; check: pnpm test)')
  })
})

describe('loopsText', () => {
  it('names only the loops that ran', () => {
    expect(loopsText(NO_LOOPS)).toBe('')
    expect(loopsText({ planCritic: 2, codeCritic: 1, checkFails: 0 })).toBe('plan critic 2 · code critic 1')
    expect(loopsText({ planCritic: 0, codeCritic: 0, checkFails: 2 })).toBe('checks failed 2 in a row')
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

  it('shows the rounds of the loops', () => {
    render(<FactoryBar toolId="claude-code" item={item('ready', REPOS, { loops: { planCritic: 1, codeCritic: 2, checkFails: 0 } })} />)
    expect(screen.getByText('plan critic 1 · code critic 2')).toBeInTheDocument()
  })

  it('approves or rejects each proposed rule, and hides it after the decision', async () => {
    const fetchSpy = stubApprove(200, { decided: 'approved' })
    const rules = [{ id: 7, agent: 'coder', rule: 'Run the tests before you commit.' }, { id: 8, agent: 'critic', rule: 'Run each proof test.' }]
    render(<FactoryBar toolId="claude-code" item={item('ready', REPOS, { rules })} />)
    expect(screen.getByText('2 proposed rules')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Approve' })[0])
    await waitFor(() => expect(screen.queryByText('Run the tests before you commit.')).not.toBeInTheDocument())
    expect(fetchSpy).toHaveBeenCalledWith('/api/agent-tools/claude-code/factory/items/RES-1-ab12/rules/7', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: 'approve' }),
    })
    expect(screen.getByText('1 proposed rule')).toBeInTheDocument()
  })

  it('keeps a rule and says why when the decision failed', async () => {
    stubApprove(409, { error: 'The coder has 20 learned rules, the limit.' })
    render(<FactoryBar toolId="claude-code" item={item('ready', REPOS, { rules: [{ id: 7, agent: 'coder', rule: 'R.' }] })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('20 learned rules'))
    expect(screen.getByText('R.')).toBeInTheDocument()
  })

  it('says when the approval failed, and keeps the button', async () => {
    stubApprove(409, { error: 'The plan of this item has no Repositories list yet.' })
    render(<FactoryBar toolId="claude-code" item={item('open')} />)
    fireEvent.click(screen.getByRole('button', { name: 'Approve plan' }))
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('no Repositories list yet'))
    expect(screen.getByRole('button', { name: 'Approve plan' })).toBeEnabled()
  })
})
