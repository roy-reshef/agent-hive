// @vitest-environment jsdom

/**
 * Plan usage settings: the Live usage refresh switch is off by default, warns
 * that it sends the Claude login token, and stores its value when toggled.
 */

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { PlanUsageSettings } from '@/components/settings/usage-settings'

const sw = () => screen.getByRole('switch', { name: 'Live usage refresh' })

describe('PlanUsageSettings', () => {
  afterEach(() => {
    cleanup()
    window.localStorage.clear()
  })

  it('is off by default and warns about the login token and the terms', () => {
    render(<PlanUsageSettings />)
    expect(sw().getAttribute('aria-checked')).toBe('false')
    expect(screen.getByText(/third-party tools/i)).toBeTruthy()
    expect(screen.getByText(/may conflict with your plan terms/i)).toBeTruthy()
  })

  it('stores the switch when turned on', () => {
    render(<PlanUsageSettings />)
    fireEvent.click(sw())
    expect(sw().getAttribute('aria-checked')).toBe('true')
    expect(window.localStorage.getItem('agenthive:usage:live')).toBe('true')
  })
})
