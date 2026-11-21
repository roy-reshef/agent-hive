import type { SVGProps } from 'react'

/** Cell outlines of the mark (pointy-top hexagons in a 64x64 box): two base cells and the top cell. */
const BASE_CELLS = [
  '16.76,29.40 30.44,37.30 30.44,53.10 16.76,61.00 3.07,53.10 3.07,37.30',
  '47.24,29.40 60.93,37.30 60.93,53.10 47.24,61.00 33.56,53.10 33.56,37.30',
]
const TOP_CELL = '32.00,3.00 45.68,10.90 45.68,26.70 32.00,34.60 18.32,26.70 18.32,10.90'

/**
 * AgentHive mark: three hive cells. The top cell is the active agent.
 *
 * WHY currentColor: the header colors it with the accent color (`.shell-brand-logo`), so the mark follows the theme.
 * The base cells use lower opacity instead of a second color for the same reason.
 * The favicon and app icons are static files in `app/` and `public/brand/`.
 */
export function AgentHiveLogo({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="currentColor"
      focusable="false"
      viewBox="0 0 64 64"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      {BASE_CELLS.map((points) => (
        <polygon key={points} points={points} opacity={0.55} />
      ))}
      <polygon points={TOP_CELL} />
    </svg>
  )
}
