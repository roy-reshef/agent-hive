// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { HelpTip } from '@/components/ui/help-tip'

describe('HelpTip', () => {
  afterEach(() => {
    cleanup()
  })

  it('is closed until clicked, then shows the explanation', () => {
    render(<HelpTip topic="Sessions"><p>What sessions are.</p></HelpTip>)
    const button = screen.getByRole('button', { name: 'About Sessions' })
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(button)

    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('dialog', { name: 'Sessions' }).textContent).toContain('What sessions are.')
  })

  it('closes on Escape and on a click outside', () => {
    render(<div><HelpTip topic="Sessions"><p>x</p></HelpTip><span>outside</span></div>)
    fireEvent.click(screen.getByRole('button', { name: 'About Sessions' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'About Sessions' }))
    fireEvent.pointerDown(screen.getByText('outside'))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
