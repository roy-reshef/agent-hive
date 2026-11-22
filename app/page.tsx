import { redirect } from 'next/navigation'
import { TOOL_IDS, getDefinition } from '@/lib/agent-tools/registry'

/** `/` opens the first provider at its default route (/claude-code/missions). */
export default function HomePage() {
  redirect(`/${TOOL_IDS[0]}${getDefinition(TOOL_IDS[0]).defaultRoute}`)
}
