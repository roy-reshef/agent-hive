import { notFound } from 'next/navigation'
import { SettingsPage } from '@/components/settings/settings-page'
import { isSettingsSection } from '@/lib/settings/sections'

/**
 * One settings section. An unknown section is a 404.
 */
export default async function ToolSettingsSectionPage({
  params,
}: {
  params: Promise<{ tool: string; section: string }>
}) {
  const { section } = await params
  if (!isSettingsSection(section)) notFound()
  return <SettingsPage section={section} />
}
