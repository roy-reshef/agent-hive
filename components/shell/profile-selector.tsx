'use client'

import { useEffect } from 'react'
import { useAgentTool, useProfiles } from '@/lib/agent-tools/client-hooks'
import { useProfileStore } from '@/stores/profile-store'
import { profileColorStyle } from '@/lib/profiles/profile-color'

/**
 * Sentence-case button label for a profile name ("personal" -> "Personal").
 *
 * WHY only the first letter: the rest of the name stays as configured, so a
 * name such as "org-EU" is still recognisable.
 */
function profileLabel(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/**
 * Header profile filter: "All" plus one segment per configured profile.
 *
 * WHY hidden with fewer than 2 profiles: with one profile there is nothing to
 * choose. A saved profile that is no longer configured falls back to All, so
 * the pages never stay filtered to an empty set.
 * WHY a color dot on each profile: it is the key to the profile colors of the
 * left bar icons, the page top rows and the Hive bees.
 */
export function ProfileSelector() {
  const { toolId } = useAgentTool()
  const { profiles, loading } = useProfiles(toolId)
  const profile = useProfileStore((s) => s.profile)
  const setProfile = useProfileStore((s) => s.setProfile)

  useEffect(() => {
    if (!loading && profile && !profiles.some((p) => p.name === profile)) {
      setProfile(null)
    }
  }, [loading, profile, profiles, setProfile])

  if (profiles.length < 2) return null

  const options: Array<{ value: string | null; label: string }> = [
    { value: null, label: 'All' },
    ...profiles.map((p) => ({ value: p.name, label: profileLabel(p.name) })),
  ]
  const names = profiles.map((p) => p.name)

  return (
    <nav aria-label="Profile" className="seg">
      {options.map((o) => {
        const active = o.value === profile
        return (
          <button
            key={o.label}
            type="button"
            aria-pressed={active}
            onClick={() => setProfile(o.value)}
            className={`seg-option${active ? ' is-active' : ''}`}
          >
            {o.value !== null && (
              <span className="profile-selector-dot" style={profileColorStyle(o.value, names)} aria-hidden="true" />
            )}
            {o.label}
          </button>
        )
      })}
    </nav>
  )
}
