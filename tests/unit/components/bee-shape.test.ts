/**
 * Bee shape tests
 *
 * WHY: the bee is built from solids, not drawn by hand, so a change to one
 * radius can break the mirror symmetry, cut a leg off the body, put the crown
 * inside the head, or grow the bee past the size that the tool items and name
 * plates expect. The face list must hide inner faces and face outward, or the
 * mesh shows holes.
 */

import { describe, expect, it } from 'vitest'
import {
  BEE_DETAIL,
  BEE_VOXEL,
  beeVoxels,
  crownVoxels,
  CUBE_FACES,
  exposedFaces,
  thoughtDotVoxels,
  tube,
  wingVoxels,
  type BeeVoxel,
} from '@/components/hive/scene/bee-shape'

const keyOf = ([x, y, z]: BeeVoxel) => `${x},${y},${z}`
/** Voxel step of a design step. */
const at = (design: number) => design * BEE_DETAIL

/** Number of separate pieces, where voxels that touch at a face, edge or corner join. */
function pieces(voxels: BeeVoxel[]): number {
  const left = new Set(voxels.map(keyOf))
  let count = 0
  for (const start of voxels) {
    if (!left.delete(keyOf(start))) continue
    count++
    const queue = [start]
    while (queue.length > 0) {
      const [x, y, z] = queue.pop()!
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const next: BeeVoxel = [x + dx, y + dy, z + dz, 'ink']
        if (left.delete(keyOf(next))) queue.push(next)
      }
    }
  }
  return count
}

describe('beeVoxels', () => {
  const bee = beeVoxels()

  it('is mirror-symmetric in z, on whole grid steps, with one voxel per cell', () => {
    const cells = new Set(bee.map((v) => `${keyOf(v)},${v[3]}`))
    expect(bee.every(([x, y, z, role]) => cells.has(`${x},${y},${-z},${role}`))).toBe(true)
    expect(bee.every(([x, y, z]) => [x, y, z].every(Number.isInteger))).toBe(true)
    expect(new Set(bee.map(keyOf)).size).toBe(bee.length)
  })

  it('is one piece: no leg, antenna or stinger floats apart from the body', () => {
    expect(pieces(bee)).toBe(1)
  })

  it('keeps about the size of the old bee, so items and plates still fit', () => {
    const span = (axis: 0 | 1 | 2) => (Math.max(...bee.map((v) => v[axis])) - Math.min(...bee.map((v) => v[axis])) + 1) * BEE_VOXEL
    expect(span(0)).toBeLessThanOrEqual(1.6)
    expect(span(1)).toBeLessThanOrEqual(0.8)
    expect(span(2)).toBeLessThanOrEqual(0.6)
  })

  it('has alternating stripes on the abdomen', () => {
    const roleAt = (x: number) => bee.find(([vx, vy, vz]) => vx === at(x) && vy === at(5) && vz === 0)?.[3]
    expect([-12, -10, -7, -4, -2].map(roleAt)).toEqual(['stripe', 'ink', 'stripe', 'ink', 'stripe'])
  })

  it('has an eye with a shine that shows, on both sides', () => {
    const shown = new Set(exposedFaces(bee).map(([index]) => index))
    for (const side of [-1, 1]) {
      expect(bee.some(([, , z, role]) => role === 'eye' && Math.sign(z) === side)).toBe(true)
      expect(bee.some(([, , z, role], index) => role === 'shine' && Math.sign(z) === side && shown.has(index))).toBe(true)
    }
  })
})

describe('tube', () => {
  it('holds the points near its axis, with a radius that tapers from a to b', () => {
    const solid = tube([0, 0, 0], [10, 0, 0], 2, 1)
    expect(solid.contains([0, 1.9, 0])).toBe(true)
    expect(solid.contains([10, 1.5, 0])).toBe(false)
    expect(solid.contains([10, 0.9, 0])).toBe(true)
    // Round end past b.
    expect(solid.contains([10.8, 0, 0])).toBe(true)
    expect(solid.contains([11.2, 0, 0])).toBe(false)
    expect(solid.min).toEqual([-2, -2, -2])
    expect(solid.max).toEqual([12, 2, 2])
  })
})

describe('wingVoxels, crownVoxels and thoughtDotVoxels', () => {
  it('builds a flat wing on its own side, with a rim around a see-through middle', () => {
    for (const side of [-1, 1] as const) {
      const wing = wingVoxels(side)
      expect(wing.every(([, y, z]) => y === 0 && Math.sign(z) === side)).toBe(true)
      expect(wing.some(([, , , role]) => role === 'vein')).toBe(true)
      expect(wing.some(([, , , role]) => role === 'wing')).toBe(true)
    }
  })

  it('puts the crown on top of the head, not inside the bee, in one piece', () => {
    const body = new Set(beeVoxels().map(keyOf))
    const crown = crownVoxels()
    expect(crown.length).toBeGreaterThan(0)
    expect(crown.some((v) => body.has(keyOf(v)))).toBe(false)
    expect(Math.min(...crown.map(([, y]) => y))).toBe(at(10))
    expect(pieces(crown)).toBe(1)
  })

  it('makes a thought dot a small ball', () => {
    const dot = thoughtDotVoxels()
    expect(dot.length).toBeGreaterThan(6)
    expect(dot.every(([x, y, z]) => Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) <= at(1.6))).toBe(true)
  })
})

describe('exposedFaces and CUBE_FACES', () => {
  it('keeps only the faces with no voxel next to them', () => {
    expect(exposedFaces([[0, 0, 0]])).toHaveLength(6)
    expect(exposedFaces([[0, 0, 0], [1, 0, 0]])).toHaveLength(10)
    const cube: Array<[number, number, number]> = []
    for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) for (let z = 0; z < 3; z++) cube.push([x, y, z])
    const faces = exposedFaces(cube)
    expect(faces).toHaveLength(54)
    // The middle voxel (index 13) has no face to draw.
    expect(faces.some(([index]) => index === 13)).toBe(false)
  })

  it('winds every face counter-clockwise seen from outside', () => {
    for (const { normal, corners: [a, b, c, d] } of CUBE_FACES) {
      for (const [p, q, r] of [[a, b, c], [a, c, d]]) {
        const u = q.map((v, i) => v - p[i])
        const w = r.map((v, i) => v - p[i])
        const cross = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
        expect(cross.map((v, i) => Math.sign(v) === Math.sign(normal[i]))).toEqual([true, true, true])
      }
    }
  })
})
