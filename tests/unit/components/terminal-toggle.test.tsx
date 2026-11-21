// @vitest-environment jsdom

/**
 * Tests for the Replay | Terminal switch of the session page
 * (components/terminal/terminal-toggle.tsx) and its hint texts.
 *
 * WHY: the hint names the provider's CLI and resume command, which come from
 * its UI definition; Claude Code must keep its current text. The switch must
 * show the current view, say why Terminal is disabled, and always let an
 * open terminal go back to the replay.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import claudeDefinition from '@/lib/agent-tools/claude-code/definition'

vi.mock('@/lib/agent-tools/client-hooks', () => ({
  useAgentTool: () => ({ toolId: 'claude-code', definition: claudeDefinition, href: (route: string) => `/claude-code${route}` }),
}))

import { TerminalToggle, unavailableHint, unavailableLabel } from '@/components/terminal/terminal-toggle'

afterEach(() => {
  cleanup()
})

describe('unavailableHint', () => {
  it('keeps the Claude Code texts', () => {
    expect(unavailableHint('disabled', 's-1', claudeDefinition.ui)).toBe(
      'Terminal control is off. Start the dashboard with: agenthive serve <claude-dir>',
    )
    expect(unavailableHint('not_in_tmux', 's-1', claudeDefinition.ui)).toBe(
      'This claude does not run in agenthive tmux, or it ended. To continue it here, exit it and run: agenthive claude --resume s-1',
    )
  })

  it("uses another provider's CLI name and resume command", () => {
    const ui = { cliName: 'agent', resumeCommand: (id: string) => `agenthive agent resume ${id}` }
    expect(unavailableHint('not_in_tmux', 'x', ui)).toContain('This agent does not run')
    expect(unavailableHint('not_in_tmux', 'x', ui)).toContain('run: agenthive agent resume x')
  })
})

describe('unavailableLabel', () => {
  it('gives a short reason for each case', () => {
    expect(unavailableLabel('disabled')).toBe('Terminal control is off')
    expect(unavailableLabel('not_in_tmux')).toBe('Not in agenthive tmux')
    expect(unavailableLabel('moved')).toBe('Runs as a new session')
  })
})

describe('unavailableHint for a moved session', () => {
  it('says the claude runs another session now, and that Terminal opens it', () => {
    expect(unavailableHint('moved', 's-1', claudeDefinition.ui)).toBe(
      'This claude runs another session now (after /clear or /resume). Terminal opens that session.',
    )
  })
})

describe('TerminalToggle', () => {
  const replay = () => screen.getByRole('button', { name: 'Replay' })
  const terminal = () => screen.getByRole('button', { name: 'Terminal' })

  it('shows nothing until availability is known', () => {
    const { container } = render(<TerminalToggle availability={null} open={false} onToggle={() => {}} sessionId="s-1" />)
    expect(container).toBeEmptyDOMElement()
  })

  it('marks Replay as the current view and opens the terminal from Terminal', () => {
    const onToggle = vi.fn()
    render(<TerminalToggle availability={{ available: true }} open={false} onToggle={onToggle} sessionId="s-1" />)
    expect(replay()).toHaveAttribute('aria-pressed', 'true')
    expect(terminal()).toHaveAttribute('aria-pressed', 'false')
    expect(terminal()).toBeEnabled()
    fireEvent.click(replay())
    expect(onToggle).not.toHaveBeenCalled()
    fireEvent.click(terminal())
    expect(onToggle).toHaveBeenCalledOnce()
    expect(screen.queryByText('Not in agenthive tmux')).toBeNull()
  })

  it('marks Terminal as the current view and goes back from Replay', () => {
    const onToggle = vi.fn()
    render(<TerminalToggle availability={{ available: true }} open onToggle={onToggle} sessionId="s-1" />)
    expect(terminal()).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(terminal())
    expect(onToggle).not.toHaveBeenCalled()
    fireEvent.click(replay())
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it('disables Terminal with a short reason and the fix in the tooltip', () => {
    render(<TerminalToggle availability={{ available: false, reason: 'not_in_tmux' }} open={false} onToggle={() => {}} sessionId="s-1" />)
    expect(terminal()).toBeDisabled()
    expect(terminal()).toHaveAttribute('title', expect.stringContaining('agenthive claude --resume s-1'))
    expect(screen.getByText('Not in agenthive tmux')).toBeInTheDocument()
  })

  it('lets Terminal continue a session not in agenthive tmux when the page can', () => {
    const onToggle = vi.fn()
    const onContinue = vi.fn()
    render(<TerminalToggle availability={{ available: false, reason: 'not_in_tmux' }} open={false} onToggle={onToggle} onContinue={onContinue} sessionId="s-1" />)
    expect(terminal()).toBeEnabled()
    expect(terminal()).toHaveAttribute('title', expect.stringContaining('resume it or to start a new claude'))
    expect(screen.getByText('Not in agenthive tmux')).toBeInTheDocument()
    fireEvent.click(terminal())
    expect(onContinue).toHaveBeenCalledOnce()
    expect(onToggle).not.toHaveBeenCalled()
  })

  // WHY: after /clear the old session has no pane, but its claude still runs;
  // a resume there started a second claude.
  it('opens the session the claude runs now for a moved session, never the continue dialog', () => {
    const onToggle = vi.fn()
    const onContinue = vi.fn()
    const onOpenMoved = vi.fn()
    render(
      <TerminalToggle
        availability={{ available: false, reason: 'moved', movedTo: 's-2' }}
        open={false}
        onToggle={onToggle}
        onContinue={onContinue}
        onOpenMoved={onOpenMoved}
        sessionId="s-1"
      />,
    )
    expect(terminal()).toBeEnabled()
    expect(terminal()).toHaveAttribute('title', expect.stringContaining('Terminal opens that session'))
    expect(screen.getByText('Runs as a new session')).toBeInTheDocument()
    fireEvent.click(terminal())
    expect(onOpenMoved).toHaveBeenCalledWith('s-2')
    expect(onContinue).not.toHaveBeenCalled()
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('keeps Terminal disabled with control off, also when the page can continue', () => {
    render(<TerminalToggle availability={{ available: false, reason: 'disabled' }} open={false} onToggle={() => {}} onContinue={() => {}} sessionId="s-1" />)
    expect(terminal()).toBeDisabled()
  })

  it('says when terminal control is off', () => {
    render(<TerminalToggle availability={{ available: false, reason: 'disabled' }} open={false} onToggle={() => {}} sessionId="s-1" />)
    expect(terminal()).toBeDisabled()
    expect(screen.getByText('Terminal control is off')).toBeInTheDocument()
  })

  it('lets an open terminal go back after it lost its pane, without a reason', () => {
    const onToggle = vi.fn()
    render(<TerminalToggle availability={{ available: false, reason: 'not_in_tmux' }} open onToggle={onToggle} sessionId="s-1" />)
    expect(terminal()).toBeEnabled()
    expect(screen.queryByText('Not in agenthive tmux')).toBeNull()
    fireEvent.click(replay())
    expect(onToggle).toHaveBeenCalledOnce()
  })
})
