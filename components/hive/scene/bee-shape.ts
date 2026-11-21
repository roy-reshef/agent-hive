/**
 * Voxel shapes of the bee and its crown, at a fine grid.
 *
 * WHAT: the shapes are solids (ellipsoids, tapered tubes, a ring) drawn in
 * design steps of BEE_UNIT world units. They are filled with BEE_DETAIL
 * voxels per design step. Each voxel is [x, y, z, role] in voxel steps
 * (BEE_VOXEL world units). +x is the head, +y is up, z is the side. The scene
 * turns roles into theme colors.
 *
 * WHY solids, not voxels by hand: the resolution is one number. A finer grid
 * keeps the same bee, only smoother. Legs and antennae have a radius in design
 * steps, so they keep their thickness at every resolution.
 *
 * WHY pure (no three.js): the shape can be tested without WebGL.
 */

export type BeeRole = 'stripe' | 'ink' | 'fuzz' | 'eye' | 'shine' | 'gold' | 'wing' | 'vein'
export type BeeVoxel = [number, number, number, BeeRole]

/** World size of one design step. The scene places the wings and the hand in design steps. */
export const BEE_UNIT = 0.05

/** Voxels per design step. 2 makes a voxel six times smaller than in the first bee (0.15). */
export const BEE_DETAIL = 2

/** World size of one voxel. */
export const BEE_VOXEL = BEE_UNIT / BEE_DETAIL

type Point = [number, number, number]

/** A shape in design steps: a box that holds it, and a test for a point inside. */
interface Solid {
  min: Point
  max: Point
  contains: (p: Point) => boolean
}

type Role = BeeRole | ((p: Point) => BeeRole)

const key = (x: number, y: number, z: number) => `${x},${y},${z}`

function ellipsoid(center: Point, radii: Point): Solid {
  return {
    min: center.map((c, i) => c - radii[i]) as Point,
    max: center.map((c, i) => c + radii[i]) as Point,
    contains: (p) => p.reduce((sum, v, i) => sum + ((v - center[i]) / radii[i]) ** 2, 0) <= 1,
  }
}

const ball = (center: Point, radius: number) => ellipsoid(center, [radius, radius, radius])

/**
 * A tube from a to b with round ends. Its radius goes from ra at a to rb at b.
 *
 * WHY a radius, not a line of voxels: a line one voxel thick gets thinner
 * with each step of detail; a tube keeps its thickness.
 *
 * @param a - Start, in design steps
 * @param b - End, in design steps
 * @param ra - Radius at a
 * @param rb - Radius at b (default: ra)
 */
export function tube(a: Point, b: Point, ra: number, rb = ra): Solid {
  const ab = b.map((v, i) => v - a[i])
  const length2 = ab.reduce((sum, v) => sum + v * v, 0)
  const r = Math.max(ra, rb)
  return {
    min: a.map((v, i) => Math.min(v, b[i]) - r) as Point,
    max: a.map((v, i) => Math.max(v, b[i]) + r) as Point,
    contains: (p) => {
      // t: where the nearest point of the axis is, from 0 (at a) to 1 (at b).
      const t = Math.min(1, Math.max(0, p.reduce((sum, v, i) => sum + (v - a[i]) * ab[i], 0) / length2))
      const distance2 = p.reduce((sum, v, i) => sum + (v - a[i] - ab[i] * t) ** 2, 0)
      return distance2 <= (ra + (rb - ra) * t) ** 2
    },
  }
}

/** Voxel positions (in voxel steps) whose centers are inside the solid. */
function fill(solid: Solid): Point[] {
  const [lo, hi] = [solid.min, solid.max].map((corner) => corner.map((v) => v * BEE_DETAIL))
  const points: Point[] = []
  for (let x = Math.floor(lo[0]); x <= Math.ceil(hi[0]); x++) {
    for (let y = Math.floor(lo[1]); y <= Math.ceil(hi[1]); y++) {
      for (let z = Math.floor(lo[2]); z <= Math.ceil(hi[2]); z++) {
        if (solid.contains([x / BEE_DETAIL, y / BEE_DETAIL, z / BEE_DETAIL])) points.push([x, y, z])
      }
    }
  }
  return points
}

/**
 * Fills the solids in order. A later solid paints over an earlier one where
 * they meet (the eyes paint over the head). A role function gets the voxel
 * in design steps.
 */
function paint(layers: Array<[Solid, Role]>): BeeVoxel[] {
  const voxels = new Map<string, BeeVoxel>()
  for (const [solid, role] of layers) {
    for (const p of fill(solid)) {
      const name = typeof role === 'function' ? role(p.map((v) => v / BEE_DETAIL) as Point) : role
      voxels.set(key(...p), [...p, name])
    }
  }
  return [...voxels.values()]
}

/** Abdomen bands, three design steps wide from the tip; the tip itself is dark. */
const band = ([x]: Point): BeeRole => (x < -13 ? 'ink' : Math.floor((x + 14) / 3) % 2 === 0 ? 'stripe' : 'ink')

/** Eye, shine, antenna and the three legs on one side of the bee. */
function sideParts(side: number): Array<[Solid, Role]> {
  const legs = ([[5, 1.5], [3, 0], [1, -1.5]] as const).flatMap(([x0, dx]): Array<[Solid, Role]> => [
    [tube([x0, 3, side * 2], [x0 + dx, 1, side * 4], 0.55, 0.45), 'ink'],
    [tube([x0 + dx, 1, side * 4], [x0 + dx * 1.6, -1, side * 5], 0.45, 0.35), 'ink'],
  ])
  return [
    [ellipsoid([9, 7, side * 2.2], [1.6, 1.8, 1.2]), 'eye'],
    [ball([10, 8, side * 2], 0.6), 'shine'],
    [tube([9, 9, side], [11, 12, side * 2], 0.45, 0.4), 'ink'],
    [ball([11.6, 12.4, side * 2], 0.9), 'ink'],
    ...legs,
  ]
}

/**
 * Voxels of the bee: abdomen with stripes and a stinger, waist, fuzzy
 * thorax, head with eyes and a shine, two antennae with a club, six legs.
 * The bee is mirror-symmetric in z.
 */
export function beeVoxels(): BeeVoxel[] {
  return paint([
    [ellipsoid([-7, 5, 0], [8.5, 5, 5]), band],
    [tube([-15, 4, 0], [-17.5, 4, 0], 0.8, 0.25), 'ink'],
    [ellipsoid([0, 5.5, 0], [1.5, 2, 2]), 'ink'],
    [ellipsoid([3, 6, 0], [3.5, 4, 4]), 'fuzz'],
    [ellipsoid([8, 6.5, 0], [3, 3.2, 3.2]), 'ink'],
    ...sideParts(-1),
    ...sideParts(1),
  ])
}

/**
 * Voxels of one wing: a flat oval, one voxel thick, with a rim, reaching out
 * from its hinge at the origin to the bee's side and a little back.
 *
 * @param side - 1 for the +z wing, -1 for the -z wing
 */
export function wingVoxels(side: 1 | -1): BeeVoxel[] {
  // The oval in design steps; it starts one design step out from the hinge.
  const inside = (x: number, z: number) => z >= BEE_DETAIL && ((x / BEE_DETAIL + 2) / 5.5) ** 2 + ((z / BEE_DETAIL - 4.5) / 4) ** 2 <= 1
  const voxels: BeeVoxel[] = []
  for (let x = Math.floor(-7.5 * BEE_DETAIL); x <= Math.ceil(3.5 * BEE_DETAIL); x++) {
    for (let z = BEE_DETAIL; z <= Math.ceil(8.5 * BEE_DETAIL); z++) {
      if (!inside(x, z)) continue
      const rim = !inside(x + 1, z) || !inside(x - 1, z) || !inside(x, z + 1) || !inside(x, z - 1)
      voxels.push([x, 0, side * z, rim ? 'vein' : 'wing'])
    }
  }
  return voxels
}

/** Voxels of one thought dot: a small ball around the origin. */
export function thoughtDotVoxels(): BeeVoxel[] {
  return paint([[ball([0, 0, 0], 1.6), 'shine']])
}

/**
 * Voxels of the crown that a bee wears while a skill is loaded: a ring on
 * the head with three points, in the bee's grid.
 */
export function crownVoxels(): BeeVoxel[] {
  // Centered a little behind the head's middle (x 8), so it misses the antennae.
  // The points start above the ring's base: their round ends must not reach into the head.
  const ring: Solid = {
    min: [4.8, 10, -2.2],
    max: [9.2, 10.5, 2.2],
    contains: ([x, y, z]) => y >= 10 && y <= 10.5 && Math.hypot(x - 7, z) >= 1.2 && Math.hypot(x - 7, z) <= 2.2,
  }
  const points = ([[9, 0], [7, -2], [7, 2]] as const).map(([x, z]): [Solid, Role] => [tube([x, 10.75, z], [x, 12, z], 0.75, 0.4), 'gold'])
  return paint([[ring, 'gold'], ...points])
}

/** One face of a voxel cube: its normal and the four corners, counter-clockwise from outside. */
interface Face { normal: Point; corners: [Point, Point, Point, Point] }

const h = 0.5
export const CUBE_FACES: Face[] = [
  { normal: [1, 0, 0], corners: [[h, -h, -h], [h, h, -h], [h, h, h], [h, -h, h]] },
  { normal: [-1, 0, 0], corners: [[-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h]] },
  { normal: [0, 1, 0], corners: [[-h, h, -h], [-h, h, h], [h, h, h], [h, h, -h]] },
  { normal: [0, -1, 0], corners: [[-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h]] },
  { normal: [0, 0, 1], corners: [[-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]] },
  { normal: [0, 0, -1], corners: [[-h, -h, -h], [-h, h, -h], [h, h, -h], [h, -h, -h]] },
]

/**
 * The faces to draw: each voxel face that has no voxel next to it.
 *
 * WHY: a fine bee has about ten thousand voxels; drawing all six faces of
 * each makes many times more triangles than the faces anyone can see.
 *
 * @param points - Voxel grid positions
 * @returns Pairs of [index into points, index into CUBE_FACES]
 */
export function exposedFaces(points: ReadonlyArray<readonly [number, number, number, ...unknown[]]>): Array<[number, number]> {
  const filled = new Set(points.map(([x, y, z]) => key(x, y, z)))
  const faces: Array<[number, number]> = []
  points.forEach(([x, y, z], index) => {
    CUBE_FACES.forEach(({ normal: [nx, ny, nz] }, face) => {
      if (!filled.has(key(x + nx, y + ny, z + nz))) faces.push([index, face])
    })
  })
  return faces
}
