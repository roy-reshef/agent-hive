import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/**
 * Selected profile filter for every page (dashboard, sessions).
 *
 * WHY persisted: the choice (for example "personal") should survive a reload.
 * `null` means all profiles. Data hooks add it as the `profile` query param.
 */
interface ProfileState {
  profile: string | null
  setProfile: (profile: string | null) => void
}

export const PROFILE_STORAGE_KEY = 'agenthive:profile'

export const useProfileStore = create<ProfileState>()(
  persist(
    (set) => ({
      profile: null,
      setProfile: (profile) => set({ profile }),
    }),
    { name: PROFILE_STORAGE_KEY },
  ),
)
