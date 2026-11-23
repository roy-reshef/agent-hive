/**
 * Profile colors: the one color of each profile, used on every page.
 *
 * WHAT: the profile picker, the sidebar agent and shell icons, the top row of
 * a session or shell page, and the Hive bees all show the same color for a
 * profile.
 * WHY one module: each place picks the color on its own and they must agree.
 * They pass on a CSS color token, so light and dark themes both work.
 */

import type { CSSProperties } from 'react'

/**
 * Profile colors, in profile order. The first is the app accent, the bee of a
 * one-profile setup. Far-apart hues first, so two profiles differ clearly.
 * Not used: amber and orange (the honey), red (the error puff), lime (the
 * crown). Green is last because the idle ring of a sidebar agent is green: an
 * idle agent of a green profile would show a green ring on a green icon.
 */
export const PROFILE_TOKENS = ['--accent', '--cat-cyan', '--cat-magenta', '--cat-blue', '--cat-orchid', '--cat-green']

/**
 * Color token of a profile: the main color of its bees.
 *
 * WHY the profile order, not a hash of the name: a hash can give two
 * profiles the same color; the order gives the first six profiles six colors.
 * A profile that is not in the list (the list is still loading) gets the
 * first color, because a bee always needs one.
 *
 * @param profile  - The profile name (personal, default), if known
 * @param profiles - The configured profile names, in their configured order
 */
export function profileToken(profile: string | undefined, profiles: readonly string[]): string {
  const index = profile === undefined ? -1 : profiles.indexOf(profile)
  return PROFILE_TOKENS[Math.max(0, index) % PROFILE_TOKENS.length]
}

/**
 * The `--profile` CSS property for an element tinted in a profile's color,
 * or undefined for no tint.
 *
 * WHY no tint with fewer than 2 profiles: every element would get the same
 * color, which tells you nothing (the profile picker hides then too).
 * WHY no tint for an unknown profile: a wrong color is worse than none.
 *
 * @param profile  - The profile name, if known
 * @param profiles - The configured profile names, in their configured order
 */
export function profileColorStyle(profile: string | undefined, profiles: readonly string[]): CSSProperties | undefined {
  if (profiles.length < 2 || profile === undefined || !profiles.includes(profile)) return undefined
  return { '--profile': `var(${profileToken(profile, profiles)})` } as CSSProperties
}
