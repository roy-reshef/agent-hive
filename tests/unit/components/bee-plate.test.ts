/**
 * Bee name plate tests
 *
 * WHY: the plate must show the same short name as the sidebar icon, the full
 * name, and no state text or worker count (the sidebar and the 3D effects
 * show them).
 * Session names come from the user, so they must not inject HTML.
 */

import { describe, expect, it } from 'vitest'
import { plateHtml } from '@/components/hive/scene/bee-plate'

const view = (overrides: Partial<Parameters<typeof plateHtml>[0]> = {}) => ({
  label: 'agent hive fix', worker: false, skills: [], ...overrides,
})

describe('plateHtml', () => {
  it('shows the sidebar initials, then the full name', () => {
    expect(plateHtml(view())).toBe('<span class="hive-plate-initials">AH</span><b title="agent hive fix">agent hive fix</b>')
  })

  it('shows no state text', () => {
    expect(plateHtml(view())).not.toMatch(/hive-plate-state|thinking|needs you/)
  })

  it('shows no initials for a worker: workers have no sidebar icon', () => {
    expect(plateHtml(view({ label: 'Explore the repo', worker: true }))).toBe('<b title="Explore the repo">Explore the repo</b>')
  })

  it('shows the skills after the name, and no worker count', () => {
    const html = plateHtml(view({ skills: ['pdf'] }))
    expect(html).toBe('<span class="hive-plate-initials">AH</span><b title="agent hive fix">agent hive fix</b><i class="hive-plate-skill">pdf</i>')
    expect(html).not.toContain('workers')
  })

  it('escapes HTML in the name and the skills', () => {
    const html = plateHtml(view({ label: '<img src=x> "a"', skills: ['<b>'] }))
    expect(html).not.toMatch(/<img|<b>&|<i class="hive-plate-skill"><b>/)
    expect(html).toContain('&lt;img src=x&gt; &quot;a&quot;')
    expect(html).toContain('<i class="hive-plate-skill">&lt;b&gt;</i>')
  })
})
