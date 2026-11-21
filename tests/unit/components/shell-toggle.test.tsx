// @vitest-environment jsdom

/**
 * Shell toggle tests.
 *
 * WHY: the shell needs terminal control and a session directory, but no
 * claude pane, so it must open for ended sessions too. An open shell must
 * always be able to close.
 */

import '@testing-library/jest-dom/vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ShellToggle, shellUnavailableHint } from '@/components/terminal/shell-toggle'

afterEach(() => {
  cleanup()
})

describe('shellUnavailableHint', () => {
  it('allows a session not in tmux, but not one without control or a directory', () => {
    expect(shellUnavailableHint({ available: true }, '/w')).toBeNull()
    expect(shellUnavailableHint({ available: false, reason: 'not_in_tmux' }, '/w')).toBeNull()
    expect(shellUnavailableHint({ available: false, reason: 'disabled' }, '/w')).toMatch(/agenthive serve/)
    expect(shellUnavailableHint({ available: true }, undefined)).toMatch(/no directory/)
  })
})

describe('ShellToggle', () => {
  it('shows nothing until availability is known', () => {
    const { container } = render(<ShellToggle availability={null} cwd="/w" open={false} onToggle={() => {}} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('opens a shell for an ended session', () => {
    const onToggle = vi.fn()
    render(<ShellToggle availability={{ available: false, reason: 'not_in_tmux' }} cwd="/w/app" open={false} onToggle={onToggle} />)
    const button = screen.getByRole('button', { name: 'Shell' })
    expect(button).toBeEnabled()
    expect(button).toHaveAttribute('title', 'Open a shell in /w/app')
    fireEvent.click(button)
    expect(onToggle).toHaveBeenCalledOnce()
  })

  it('is disabled with control off, but an open shell can still close', () => {
    const { rerender } = render(<ShellToggle availability={{ available: false, reason: 'disabled' }} cwd="/w" open={false} onToggle={() => {}} />)
    expect(screen.getByRole('button', { name: 'Shell' })).toBeDisabled()
    rerender(<ShellToggle availability={{ available: false, reason: 'disabled' }} cwd="/w" open onToggle={() => {}} />)
    expect(screen.getByRole('button', { name: 'Shell' })).toBeEnabled()
  })
})
