import { describe, expect, it } from 'vitest'
import { isSettingsSection, SETTINGS_SECTIONS } from './sections'

describe('isSettingsSection', () => {
  it('accepts each listed section and nothing else', () => {
    expect(SETTINGS_SECTIONS.every((section) => isSettingsSection(section.id))).toBe(true)
    expect(isSettingsSection('notifications')).toBe(true)
    expect(isSettingsSection('nope')).toBe(false)
  })
})
