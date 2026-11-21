import { redirect } from 'next/navigation'
import { SETTINGS_SECTIONS } from '@/lib/settings/sections'

/**
 * Settings: opens the first section, so each section has one URL.
 */
export default async function ToolSettingsIndex({ params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params
  redirect(`/${tool}/settings/${SETTINGS_SECTIONS[0].id}`)
}
