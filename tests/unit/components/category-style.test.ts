/**
 * Tests for the one tool category style map (components/replay/category-style.ts).
 */

import { describe, expect, it } from 'vitest'
import { categoryStyle } from '@/components/replay/category-style'

describe('categoryStyle', () => {
  it('gives each stored category its label and color', () => {
    expect(categoryStyle('Edit')).toEqual({ label: 'Edit', color: 'var(--accent)' })
    expect(categoryStyle('Bash')).toEqual({ label: 'Bash', color: 'var(--cat-lavender)' })
    expect(categoryStyle('Task')).toEqual({ label: 'Task', color: 'var(--cat-amber)' })
    expect(categoryStyle('Write')).toEqual({ label: 'Write', color: 'var(--cat-lime)' })
  })

  it('falls back to the Other style for an unknown category', () => {
    expect(categoryStyle('Glob')).toEqual({ label: 'Tool', color: 'var(--muted-foreground)' })
    expect(categoryStyle('Other')).toEqual(categoryStyle('anything'))
  })
})
