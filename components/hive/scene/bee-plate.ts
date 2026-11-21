/**
 * Name plate of a bee in the Hive scene.
 *
 * WHAT: the HTML of the plate above a bee: the short name (the initials of
 * the sidebar icon) and the full name of a main bee, then its loaded skills.
 * A worker shows only its task.
 *
 * WHY no state text and no worker count: the sidebar agent icons and the
 * bee's 3D effects (thought dots, tool in hand, "!" marker, small worker bees)
 * already show them; text on the plate repeats it and makes the plates wide.
 * WHY the sidebar initials: the same short name on the plate and on the icon
 * tells you which icon belongs to which bee.
 * WHY pure (no three.js): the plate can be tested without WebGL.
 */

import { agentInitials } from '@/lib/hive/attention'
import type { BeeView } from '../hive-model'

/** Text made safe to put in HTML text and in an attribute value. */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)
}

/**
 * HTML of a bee's name plate.
 *
 * @param view - The bee view; uses its label, worker flag and skills
 * @returns The inner HTML of the plate element
 */
export function plateHtml(view: Pick<BeeView, 'label' | 'worker' | 'skills'>): string {
  const label = escapeHtml(view.label)
  const initials = view.worker ? '' : `<span class="hive-plate-initials">${escapeHtml(agentInitials(view.label))}</span>`
  const skills = view.skills.map((skill) => `<i class="hive-plate-skill">${escapeHtml(skill)}</i>`).join('')
  return `${initials}<b title="${label}">${label}</b>${skills}`
}
