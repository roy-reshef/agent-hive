import type { MetadataRoute } from 'next'
import { TOOL_IDS, getDefinition } from '@/lib/agent-tools/registry'

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'AgentHive',
    short_name: 'AgentHive',
    description: 'Local session tracing and replay dashboard for AI coding agents.',
    // The first provider at its default route, as the home page redirects.
    start_url: `/${TOOL_IDS[0]}${getDefinition(TOOL_IDS[0]).defaultRoute}`,
    display: 'standalone',
    background_color: '#0c0915',
    theme_color: '#b990ff',
    icons: [
      {
        src: '/brand/agenthive-icon-192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        src: '/brand/agenthive-icon-512.png',
        sizes: '512x512',
        type: 'image/png',
      },
    ],
  }
}
