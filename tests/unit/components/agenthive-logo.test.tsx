// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { AgentHiveLogo } from '@/components/brand/agenthive-logo'

describe('AgentHiveLogo', () => {
  afterEach(() => {
    cleanup()
  })

  it('draws three cells and only the top cell at full opacity', () => {
    const { container } = render(<AgentHiveLogo />)

    const cells = container.querySelectorAll('polygon')
    expect(cells).toHaveLength(3)
    expect([...cells].filter((c) => !c.hasAttribute('opacity'))).toHaveLength(1)
  })

  it('uses currentColor and hides itself from screen readers', () => {
    const { container } = render(<AgentHiveLogo className="shell-brand-logo" />)

    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('fill')).toBe('currentColor')
    expect(svg?.getAttribute('aria-hidden')).toBe('true')
    expect(svg?.getAttribute('class')).toBe('shell-brand-logo')
  })
})
