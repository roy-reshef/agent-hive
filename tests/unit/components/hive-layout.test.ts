/**
 * Hive layout tests
 *
 * WHY: the hole rules decide where every bee sits. A wrong rule puts two
 * bees on one cell, packs them so their name plates overlap, scatters the
 * bees of one project, or fails when the comb is full.
 */

import { describe, expect, it } from 'vitest'
import { combCells, hexDistance, meadowCells, MIN_BEE_GAP, pickFlowerCell, pickHoleCell, type HexCell, type PlacedHole } from '@/components/hive/hive-layout'

/** The comb cells up to a ring, as the scene builds them. */
function comb(radius: number): HexCell[] {
  const cells: HexCell[] = []
  for (let q = -radius; q <= radius; q++) {
    for (let r = Math.max(-radius, -q - radius); r <= Math.min(radius, -q + radius); r++) cells.push([q, r])
  }
  return cells
}

/** Places bees one by one, as they come live. */
function placeAll(cells: HexCell[], bees: Array<{ sessionId: string; project: string }>): PlacedHole[] {
  return bees.reduce<PlacedHole[]>((placed, { sessionId, project }) => {
    const cell = pickHoleCell(cells, placed, project, sessionId)
    return cell ? [...placed, { cell, project }] : placed
  }, [])
}

const gaps = (holes: PlacedHole[]) =>
  holes.flatMap((a, i) => holes.slice(i + 1).map((b) => hexDistance(a.cell, b.cell)))

describe('hexDistance', () => {
  it('counts the steps between two cells', () => {
    expect(hexDistance([0, 0], [0, 0])).toBe(0)
    expect(hexDistance([0, 0], [1, -1])).toBe(1)
    expect(hexDistance([0, 0], [3, 0])).toBe(3)
    expect(hexDistance([-2, 1], [1, 1])).toBe(3)
    expect(hexDistance([2, -2], [-1, 2])).toBe(4)
  })
})

describe('pickHoleCell', () => {
  const cells = comb(3)

  it('keeps every two bees at least the minimum gap apart while the comb has room', () => {
    const holes = placeAll(cells, ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ sessionId: id, project: `p${i}` })))
    expect(holes).toHaveLength(5)
    expect(Math.min(...gaps(holes))).toBeGreaterThanOrEqual(MIN_BEE_GAP)
  })

  it('clusters the bees of one project at the minimum gap, apart from other projects', () => {
    const holes = placeAll(cells, [
      { sessionId: 's1', project: 'shop' },
      { sessionId: 's2', project: 'blog' },
      { sessionId: 's3', project: 'shop' },
    ])
    const [shop1, blog, shop2] = holes
    expect(hexDistance(shop1.cell, shop2.cell)).toBe(MIN_BEE_GAP)
    expect(hexDistance(shop1.cell, blog.cell)).toBeGreaterThan(MIN_BEE_GAP)
    expect(hexDistance(shop2.cell, blog.cell)).toBeGreaterThanOrEqual(MIN_BEE_GAP)
  })

  it('puts a new project on the free cell farthest from every hole', () => {
    const placed: PlacedHole[] = [{ cell: [0, 0], project: 'shop' }]
    const cell = pickHoleCell(cells, placed, 'blog', 'b1')!
    expect(hexDistance(cell, [0, 0])).toBe(Math.max(...cells.map((c) => hexDistance(c, [0, 0]))))
  })

  it('measures the spread with the distance it is given', () => {
    const placed: PlacedHole[] = [{ cell: [0, 0], project: 'shop' }]
    // A distance that counts only steps along r: the farthest cells are the ones with |r| = 3.
    const alongR = (a: HexCell, b: HexCell) => Math.abs(a[1] - b[1])
    expect(Math.abs(pickHoleCell(cells, placed, 'blog', 'b1', alongR)![1])).toBe(3)
  })

  it('picks the same cell for the same session each time, and another cell for another session', () => {
    const first = pickHoleCell(cells, [], 'shop', 'session-1')
    expect(pickHoleCell(cells, [], 'shop', 'session-1')).toEqual(first)
    const others = ['session-2', 'session-3', 'session-4', 'session-5'].map((id) => pickHoleCell(cells, [], 'shop', id)?.join(','))
    expect(others.some((cell) => cell !== first?.join(','))).toBe(true)
  })

  it('spreads as far as it can when the comb is too small for the gap', () => {
    const small = comb(1)
    const holes = placeAll(small, ['a', 'b', 'c'].map((id) => ({ sessionId: id, project: 'p' })))
    expect(holes).toHaveLength(3)
    expect(new Set(holes.map((h) => h.cell.join(','))).size).toBe(3)
    // No cell of a 7-cell comb is 3 away: the second bee takes the largest gap that is free.
    const widest = Math.max(...small.filter((c) => c.join(',') !== holes[0].cell.join(',')).map((c) => hexDistance(c, holes[0].cell)))
    expect(widest).toBeLessThan(MIN_BEE_GAP)
    expect(hexDistance(holes[0].cell, holes[1].cell)).toBe(widest)
  })

  it('takes only the cells it is given, and returns null when all have a hole', () => {
    const allowed: HexCell[] = [[0, 0], [3, 0]]
    const holes = placeAll(allowed, [{ sessionId: 'a', project: 'p' }, { sessionId: 'b', project: 'q' }])
    expect(holes.map((h) => h.cell.join(',')).sort()).toEqual(['0,0', '3,0'])
    expect(pickHoleCell(allowed, holes, 'p', 'c')).toBeNull()
  })
})

/** A hex of radius 2: 19 cells, 12 on the rim, 1 in the middle. */
const hex2 = ([q, r]: HexCell) => (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2 <= 2

describe('combCells', () => {
  it('keeps the cells the shape accepts and marks the rim', () => {
    const cells = combCells(hex2, 5)
    expect(cells).toHaveLength(19)
    expect(cells.filter((c) => c.rim)).toHaveLength(12)
    expect(cells.find((c) => c.cell[0] === 0 && c.cell[1] === 0)).toEqual({ cell: [0, 0], rim: false })
  })

  it('looks only within reach', () => {
    expect(combCells(() => true, 1)).toHaveLength(9)
  })
})

describe('meadowCells', () => {
  it('keeps the meadow cells outside the comb, with a ring of bare ground between', () => {
    // 81 cells within reach 4, minus the 19 comb cells and the 18 cells next to the comb.
    const cells = meadowCells(() => true, hex2, 4)
    expect(cells).toHaveLength(44)
    expect(cells.some((cell) => hexDistance(cell, [0, 0]) <= 3)).toBe(false)
    expect(cells).toContainEqual([4, 0])
  })

  it('keeps only the cells the meadow shape accepts', () => {
    expect(meadowCells(([q]) => q >= 4, hex2, 4).every(([q]) => q === 4)).toBe(true)
  })
})

describe('pickFlowerCell', () => {
  const line: HexCell[] = [[3, 0], [4, 0], [5, 0], [6, 0]]
  const byQ = ([q]: HexCell) => q

  it('takes the free cell nearest to the comb, two steps from every flower', () => {
    expect(pickFlowerCell(line, [], byQ)).toEqual([3, 0])
    expect(pickFlowerCell(line, [[3, 0]], byQ)).toEqual([5, 0])
  })

  it('takes the nearest free cell when none keeps the gap, and null when all have a flower', () => {
    expect(pickFlowerCell(line, [[3, 0], [5, 0]], byQ)).toEqual([4, 0])
    expect(pickFlowerCell(line, line, byQ)).toBeNull()
  })
})
