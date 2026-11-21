/**
 * Hive layout: which comb cell the hole of a new bee takes.
 *
 * WHAT: each live main session gets its own hole. A new hole goes on a free
 * cell at least MIN_BEE_GAP cells from every other hole. A bee of a project
 * that already has holes takes the allowed cell nearest to them, so a
 * project's bees form a cluster. The first bee of a project takes the
 * allowed cell farthest from every hole (the scene measures the distance on
 * the screen); the very first bee takes an arbitrary cell (the same one each
 * time for a session). When no free cell keeps the gap, the hole goes where
 * the gap to its nearest hole is the largest.
 *
 * WHY: bees over one hole per project stood half a cell apart, so their
 * name plates overlapped. Holes stay where they are while their bee lives,
 * so no bee jumps when another one comes or goes.
 * WHY the farthest cell: a random cell far enough away left bees close
 * together on a wide comb; the farthest one uses all the room there is.
 * WHY on the screen: the camera looks down at a low angle, so two cells one
 * behind the other look closer than two side by side, and their plates
 * overlap first.
 *
 * WHY pure (no three.js): the rules are tested without WebGL.
 */

/** A comb cell in axial coordinates. */
export type HexCell = readonly [q: number, r: number]

export interface PlacedHole {
  cell: HexCell
  project: string
}

/** Least cells between two holes: two empty cells between bees. */
export const MIN_BEE_GAP = 3

/** The six neighbor steps of a hex cell, in axial coordinates. */
export const HEX_NEIGHBORS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]] as const

/** A cell of the comb, with where it sits. */
export interface CombCell {
  cell: HexCell
  /** On the rim: a neighbor is outside the comb. Rim cells hold no hole and no flower. */
  rim: boolean
  /** Next to the rim: where flowers grow. */
  nearRim: boolean
}

/**
 * The cells of the comb, for any comb shape.
 *
 * WHAT: every cell within `reach` steps on each axis that `inside` accepts,
 * marked as rim (a neighbor is outside) or next to the rim.
 * WHY the shape is a function: the scene decides it in world and screen
 * units (a wide ellipse that fills a wide screen); these rules only need
 * to know which cells are in.
 *
 * @param inside - True when a cell belongs to the comb
 * @param reach  - Largest |q| and |r| to look at
 */
export function combCells(inside: (cell: HexCell) => boolean, reach: number): CombCell[] {
  const key = ([q, r]: HexCell) => `${q},${r}`
  const cells: HexCell[] = []
  for (let q = -reach; q <= reach; q++) {
    for (let r = -reach; r <= reach; r++) if (inside([q, r])) cells.push([q, r])
  }
  const neighbors = ([q, r]: HexCell): HexCell[] => HEX_NEIGHBORS.map(([dq, dr]) => [q + dq, r + dr] as const)
  const all = new Set(cells.map(key))
  const rim = new Set(cells.filter((cell) => neighbors(cell).some((n) => !all.has(key(n)))).map(key))
  return cells.map((cell) => ({
    cell,
    rim: rim.has(key(cell)),
    nearRim: !rim.has(key(cell)) && neighbors(cell).some((n) => rim.has(key(n))),
  }))
}

/** Steps between two cells of the hex grid. */
export function hexDistance([q1, r1]: HexCell, [q2, r2]: HexCell): number {
  return (Math.abs(q1 - q2) + Math.abs(r1 - r2) + Math.abs(q1 + r1 - q2 - r2)) / 2
}

/** Steps from a cell to the nearest of the holes; Infinity when there are none. */
const gapTo = (cell: HexCell, holes: readonly PlacedHole[]) => Math.min(Infinity, ...holes.map((hole) => hexDistance(cell, hole.cell)))

function hash(text: string): number {
  let value = 0
  for (const char of text) value = (value * 31 + char.charCodeAt(0)) >>> 0
  return value
}

/** The item with the smallest key; keys compare entry by entry. */
function minBy<T>(items: readonly T[], keyOf: (item: T) => number[]): T {
  const compare = (a: number[], b: number[]) => {
    const first = a.findIndex((value, i) => value !== b[i])
    return first < 0 ? 0 : a[first] - b[first]
  }
  const keyed = items.map((item) => ({ item, key: keyOf(item) }))
  return keyed.reduce((best, next) => (compare(next.key, best.key) < 0 ? next : best)).item
}

/**
 * The cell for the hole of a new bee.
 *
 * @param cells - Cells a hole can take (the scene leaves out flower cells)
 * @param placed - Holes on the comb now
 * @param project - Project of the new bee
 * @param sessionId - Session of the new bee: picks among equal cells, the same way each time
 * @param spread - Distance between two cells that a new project maximizes; steps on the comb by default
 * @returns A free cell, or null when every cell has a hole
 */
export function pickHoleCell(
  cells: readonly HexCell[],
  placed: readonly PlacedHole[],
  project: string,
  sessionId: string,
  spread: (a: HexCell, b: HexCell) => number = hexDistance,
): HexCell | null {
  const taken = new Set(placed.map(({ cell }) => cell.join(',')))
  const free = cells.filter((cell) => !taken.has(cell.join(',')))
  if (free.length === 0) return null

  // Keep the gap when a cell has it; else take the largest gap there is.
  const widest = Math.max(...free.map((cell) => gapTo(cell, placed)))
  const allowed = free.filter((cell) => gapTo(cell, placed) >= Math.min(MIN_BEE_GAP, widest))
  const own = placed.filter((hole) => hole.project === project)
  const others = placed.filter((hole) => hole.project !== project)
  const arbitrary = (cell: HexCell) => hash(`${sessionId}:${cell.join(',')}`)

  if (own.length > 0) {
    // Cluster: nearest to the project's holes, then the tightest, then away from other projects.
    return minBy(allowed, (cell) => [
      gapTo(cell, own),
      own.reduce((sum, hole) => sum + hexDistance(cell, hole.cell), 0),
      -gapTo(cell, others),
      arbitrary(cell),
    ])
  }
  // A new project: the cell farthest from every hole. With no hole yet, all tie.
  const farthest = (cell: HexCell) => Math.min(Infinity, ...placed.map((hole) => spread(cell, hole.cell)))
  return minBy(allowed, (cell) => [-farthest(cell), arbitrary(cell)])
}
