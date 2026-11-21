import { redirect } from 'next/navigation'

/**
 * Old dashboard URL. The Hive replaced the dashboard, so old links and
 * bookmarks land on it.
 */
export default async function ToolDashboardPage({ params }: { params: Promise<{ tool: string }> }) {
  const { tool } = await params
  redirect(`/${tool}/hive`)
}
