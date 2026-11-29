/**
 * Hive 3D scene (three.js).
 *
 * WHAT: draws the honeycomb floor, one hole per project, one voxel bee per
 * live session in its profile's color, MCP flowers on a meadow beside the
 * comb, name plates, and the
 * state effects (thought cloud, tool items, "!" for needs you, crown for
 * skills, error puff). It
 * pulls BeeView from the page every frame and only draws them; all rules are
 * in hive-model.ts.
 *
 * WHY colors come from CSS tokens: the Hive keeps the app's color scheme in
 * light and dark themes. The tokens are oklch, so a 1x1 canvas turns each one
 * into sRGB. A theme change rebuilds the meshes.
 *
 * WHY loaded with a dynamic import: three.js is large, and only this page
 * needs it.
 */

import * as THREE from 'three'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import { HONEY_GLOW_FILL, type BeeView, type Weather } from '../hive-model'
import { combCells, HEX_NEIGHBORS, meadowCells, pickFlowerCell, pickHoleCell, type HexCell } from '../hive-layout'
import { FAMILY_STYLES, familyStyle, serverToken, type ItemName } from '../hive-palette'
import { profileToken } from '@/lib/profiles/profile-color'
import { plateHtml } from './bee-plate'
import { BEE_UNIT, BEE_VOXEL, beeVoxels, crownVoxels, CUBE_FACES, exposedFaces, thoughtDotVoxels, wingVoxels, type BeeRole } from './bee-shape'

export interface HiveSceneOptions {
  /** Element that holds the canvas and the name plates; positioned. */
  container: HTMLElement
  /** The bees to draw now; called once per frame. */
  getViews: () => BeeView[]
  /** A bee or its name plate was clicked. */
  onPick: (sessionId: string) => void
  /** Weather from the plan usage; read once per frame. */
  getWeather: () => Weather
  /** The configured profile names, in order: they pick the bee colors. Read once per frame. */
  getProfiles: () => readonly string[]
  /** The MCP servers in first-use order (the legend): each gets a flower. Read once per frame. */
  getServers: () => readonly string[]
}

export interface HiveScene {
  setReducedMotion(on: boolean): void
  setPaused(on: boolean): void
  dispose(): void
}

// ---------------------------------------------------------------------------
// Geometry constants
// ---------------------------------------------------------------------------

const HEX = 1
const GAP = 1.06
/**
 * The comb is an ellipse on the screen, wider than deep, in world units.
 * WHY wide: the Hive card is about 3 times wider than high, and a round comb
 * left empty space on both sides while the bees stood close together.
 */
const COMB_HALF_WIDTH = 10.5
const COMB_HALF_DEPTH = 7.4
/** Largest |q| and |r| a comb cell can have. */
const COMB_REACH = 12
/**
 * The meadow: an ellipse beside the comb's left end where the MCP flowers
 * grow, in the same screen units as the comb.
 * WHY outside the comb: a bee that uses an MCP server flies out of the hive
 * to it. WHY left: the legend covers the right of the stage when it is open.
 */
const MEADOW_CENTER_ACROSS = -(COMB_HALF_WIDTH + 2.9)
const MEADOW_HALF_WIDTH = 2.6
const MEADOW_HALF_DEPTH = 6.5
const SQ3 = Math.sqrt(3)
const HOVER = 1.3
const FLIGHT_S = 0.7
/** Flight speed to a flower and back, in world units per second, and the longest flight. */
const FLIGHT_SPEED = 10
const FLIGHT_MAX_S = 2
const WORKER_SCALE = 0.62
const WORKER_HOVER = 1.0
/** Neighbor cells of a hole, in the order workers take them. */
const NEIGHBORS = HEX_NEIGHBORS
/** Clouds shown per weather. */
const CLOUDS: Record<Weather, number> = { clear: 0, 'few-clouds': 2, clouds: 4, rain: 5 }
/** The camera looks down at about 30 degrees, low enough that the wide comb reads as a field. */
const CAM_OFFSET = new THREE.Vector3(18, 15, 18)
const VIEW_HALF_HEIGHT = 6.2
/** Least half width of the view: a narrow window zooms out until the comb and the meadow fit. */
const VIEW_MIN_HALF_WIDTH = -MEADOW_CENTER_ACROSS + MEADOW_HALF_WIDTH + 0.8
/** Opacity of a bee that does not work. Its "!" stays bright, so a bee that needs you still shows. */
const IDLE_BEE_OPACITY = 0.5
/** Opacity of the see-through wings of a working bee. */
const WING_OPACITY = 0.55

type Voxel = [number, number, number, THREE.Color]
type Role = 'main' | 'handle' | 'light'

const ITEM_SHAPES: Record<ItemName, Array<[number, number, number, Role]>> = {
  hammer: [[0, 0, 0, 'handle'], [0, 1, 0, 'handle'], [0, 2, 0, 'handle'], [0, 3, 0, 'handle'], [-1, 4, 0, 'main'], [0, 4, 0, 'main'], [1, 4, 0, 'main'], [2, 4, 0, 'main']],
  brush: [[0, 0, 0, 'handle'], [0, 1, 0, 'handle'], [0, 2, 0, 'light'], [0, 3, 0, 'main'], [0, 4, 0, 'main']],
  book: [[-1, 0, 0, 'main'], [0, 0, 0, 'main'], [1, 0, 0, 'main'], [-1, 1, 0, 'light'], [0, 1, 0, 'light'], [1, 1, 0, 'light'], [-1, 2, 0, 'main'], [0, 2, 0, 'main'], [1, 2, 0, 'main']],
  globe: [[0, 0, 0, 'main'], [1, 0, 0, 'light'], [0, 1, 0, 'light'], [1, 1, 0, 'main'], [0, 0, 1, 'main'], [1, 0, 1, 'main'], [0, 1, 1, 'main'], [1, 1, 1, 'light']],
  plug: [[0, 0, 0, 'main'], [1, 0, 0, 'main'], [0, 1, 0, 'main'], [1, 1, 0, 'main'], [0, 2, 0, 'light'], [1, 2, 0, 'light'], [0, 3, 0, 'light'], [1, 3, 0, 'light']],
  scroll: [[-1, 0, 0, 'main'], [0, 0, 0, 'light'], [1, 0, 0, 'main'], [-1, 1, 0, 'main'], [0, 1, 0, 'light'], [1, 1, 0, 'main'], [-1, 2, 0, 'main'], [0, 2, 0, 'light'], [1, 2, 0, 'main']],
  horn: [[0, 0, 0, 'main'], [1, 0, 0, 'main'], [2, 0, 0, 'main'], [2, 1, 0, 'main'], [3, 1, 0, 'light'], [3, 0, 0, 'light'], [3, -1, 0, 'light']],
  wrench: [[0, 0, 0, 'main'], [0, 1, 0, 'main'], [0, 2, 0, 'main'], [-1, 3, 0, 'main'], [1, 3, 0, 'main']],
}

/** The item families, in toolbox order (the key order of FAMILY_STYLES). */
const FAMILY_ORDER = Object.keys(FAMILY_STYLES) as Array<keyof typeof FAMILY_STYLES>

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Resolve CSS color tokens to three.js colors.
 *
 * @param root - Element whose computed style holds the tokens
 */
function createPalette(root: HTMLElement): (tokenOrColor: string) => THREE.Color {
  const canvas = document.createElement('canvas')
  canvas.width = 1
  canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const style = getComputedStyle(root)
  const cache = new Map<string, THREE.Color>()
  return (tokenOrColor) => {
    const hit = cache.get(tokenOrColor)
    if (hit) return hit.clone()
    const css = tokenOrColor.startsWith('--') ? style.getPropertyValue(tokenOrColor).trim() : tokenOrColor
    const color = new THREE.Color(0x888888)
    if (ctx && css) {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = '#888888'
      ctx.fillStyle = css
      ctx.fillRect(0, 0, 1, 1)
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
      color.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace)
    }
    cache.set(tokenOrColor, color)
    return color.clone()
  }
}

/**
 * One mesh from voxels, with vertex colors. Only the faces with no voxel next
 * to them are built (see exposedFaces): a fine bee would else have ten times
 * the triangles that anyone can see.
 */
function voxelMesh(voxels: Voxel[], unit: number): THREE.Mesh {
  const faces = exposedFaces(voxels)
  const positions = new Float32Array(faces.length * 18)
  const normals = new Float32Array(faces.length * 18)
  const colors = new Float32Array(faces.length * 18)
  faces.forEach(([index, face], f) => {
    const [x, y, z, color] = voxels[index]
    const { normal, corners } = CUBE_FACES[face]
    // Two triangles per face: corners 0-1-2 and 0-2-3.
    ;[0, 1, 2, 0, 2, 3].forEach((corner, v) => {
      const o = f * 18 + v * 3
      const [cx, cy, cz] = corners[corner]
      positions.set([(x + cx) * unit, (y + cy) * unit, (z + cz) * unit], o)
      normals.set(normal, o)
      colors.set([color.r, color.g, color.b], o)
    })
  })
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true }))
  mesh.castShadow = true
  return mesh
}

/**
 * A small lightness change per voxel position, in [-amount/2, amount/2].
 *
 * WHY: one flat color per part looks like plastic; a little noise reads as
 * fur and shell at the fine bee grid. Stable per position, so the bee does
 * not flicker when it is rebuilt.
 */
function voxelJitter(x: number, y: number, z: number, amount: number): number {
  const hash = ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) >>> 0
  return ((hash % 1000) / 1000 - 0.5) * amount
}

function hashString(text: string): number {
  let hash = 0
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return hash
}

const axialToWorld = (q: number, r: number) =>
  new THREE.Vector3(SQ3 * HEX * (q + r / 2) * GAP, 0, 1.5 * HEX * r * GAP)
/**
 * True when a cell is in the comb ellipse.
 *
 * WHAT: the camera looks from +x +z, so the screen's right is (1, 0, -1) and
 * its depth is (1, 0, 1).
 */
const inComb = ([q, r]: HexCell) => {
  const pos = axialToWorld(q, r)
  const across = (pos.x - pos.z) / Math.SQRT2
  const depth = (pos.x + pos.z) / Math.SQRT2
  return (across / COMB_HALF_WIDTH) ** 2 + (depth / COMB_HALF_DEPTH) ** 2 <= 1
}

/** How much shorter depth looks than width on the screen: the sine of the camera's down angle. */
const DEPTH_ON_SCREEN = CAM_OFFSET.y / CAM_OFFSET.length()

/** Where a cell is on the screen axes: across (right) and depth (toward the camera). */
const screenAxes = ([q, r]: HexCell) => {
  const pos = axialToWorld(q, r)
  return { across: (pos.x - pos.z) / Math.SQRT2, depth: (pos.x + pos.z) / Math.SQRT2 }
}

/** True when a cell is in the meadow ellipse (see MEADOW_CENTER_ACROSS). */
const inMeadow = (cell: HexCell) => {
  const { across, depth } = screenAxes(cell)
  return ((across - MEADOW_CENTER_ACROSS) / MEADOW_HALF_WIDTH) ** 2 + (depth / MEADOW_HALF_DEPTH) ** 2 <= 1
}

/** How far a meadow cell is from the comb's left end, as it looks on the screen: flowers grow nearest first. */
const fromComb = (cell: HexCell) => {
  const { across, depth } = screenAxes(cell)
  return Math.hypot(across + COMB_HALF_WIDTH, depth * DEPTH_ON_SCREEN)
}

/**
 * Seconds of a flight to a flower or back.
 * WHY by distance: the meadow is outside the comb, so a flight can be 20
 * world units long; at a fixed FLIGHT_S a long flight looked like a jump.
 */
const flightSeconds = (distance: number) => Math.min(FLIGHT_MAX_S, Math.max(FLIGHT_S, distance / FLIGHT_SPEED))

/**
 * The distance between two cells as it looks on the screen, in world units.
 *
 * WHY: a new project's bee takes the cell farthest from the other bees by
 * this distance (pickHoleCell), so the name plates overlap least.
 */
const screenGap = ([q1, r1]: HexCell, [q2, r2]: HexCell) => {
  const d = axialToWorld(q1, r1).sub(axialToWorld(q2, r2))
  return Math.hypot((d.x - d.z) / Math.SQRT2, ((d.x + d.z) / Math.SQRT2) * DEPTH_ON_SCREEN)
}
const cellHeight = (q: number, r: number) => 0.55 + (Math.abs(q * 7 + r * 13) % 5) * 0.07

function disposeTree(object: THREE.Object3D): void {
  object.traverse((child) => {
    if (child instanceof CSS2DObject) child.element.remove()
    if (child instanceof THREE.Mesh) {
      child.geometry.dispose()
      const materials = Array.isArray(child.material) ? child.material : [child.material]
      materials.forEach((material) => material.dispose())
    }
  })
}

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------

interface Cell { q: number; r: number; top: number; pos: THREE.Vector3 }
interface Hole {
  /** Project folder of the hole's bee: bees of one project cluster. */
  project: string
  q: number
  r: number
  center: THREE.Vector3
  /** Context fill of the hole's bee. */
  honey: THREE.Mesh
  shownFill: number
  /** Last compaction seen; undefined before the first frame. */
  lastCompactionAt: string | null | undefined
  group: THREE.Group
}
interface Flower { pos: THREE.Vector3; mesh: THREE.Mesh; cell: HexCell }
interface BeeObject {
  /** Color token of the stripes and fuzz: the profile's color. */
  token: string
  root: THREE.Group
  body: THREE.Group
  mesh: THREE.Mesh
  wings: Array<{ pivot: THREE.Group; side: number; material: THREE.MeshLambertMaterial }>
  hand: THREE.Group
  items: Partial<Record<string, THREE.Mesh>>
  thought: THREE.Group
  dots: THREE.Mesh[]
  marker: THREE.Mesh
  crown: THREE.Mesh
  plate: HTMLDivElement
  plateText: string
  flight: { toolId: string; server: string; start: number; from: THREE.Vector3; seconds: number } | null
  returning: { start: number; from: THREE.Vector3; seconds: number } | null
  wasError: boolean
  /** The opacity the body has now: 1, or IDLE_BEE_OPACITY while it does not work. */
  opacity: number
}
interface Particle { mesh: THREE.Mesh; velocity: THREE.Vector3; life: number; max: number }

/**
 * Create the Hive scene in a container.
 *
 * @throws when WebGL is not available (the caller shows a fallback)
 */
export function createHiveScene(options: HiveSceneOptions): HiveScene {
  const { container } = options
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.shadowMap.enabled = true
  // three 0.187 has no PCFSoftShadowMap: it fell back to PCFShadowMap with a warning.
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.domElement.className = 'hive-gl'
  container.appendChild(renderer.domElement)
  const labels = new CSS2DRenderer()
  labels.domElement.className = 'hive-labels'
  container.appendChild(labels.domElement)

  const scene = new THREE.Scene()
  const camera = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 200)
  // Aimed behind the center, so bees at the back edge keep their plates in view.
  const target = new THREE.Vector3(-0.5, 0, -0.5)
  const placeCamera = () => {
    camera.position.copy(target).add(CAM_OFFSET)
    camera.lookAt(target)
  }
  placeCamera()

  const hemisphere = new THREE.HemisphereLight(0xffffff, 0x444444, 1.1)
  scene.add(hemisphere)
  const sun = new THREE.DirectionalLight(0xffffff, 1.5)
  sun.position.set(9, 18, 4)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048, 2048)
  Object.assign(sun.shadow.camera, { left: -16, right: 16, top: 16, bottom: -16, near: 1, far: 60 })
  scene.add(sun)

  const world = new THREE.Group()
  scene.add(world)

  let color = createPalette(document.documentElement)
  let reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  let paused = false
  let disposed = false

  const cells = new Map<string, Cell>()
  const holes = new Map<string, Hole>()
  const flowers = new Map<string, Flower>()
  const bees = new Map<string, BeeObject>()
  const particles: Particle[] = []
  /** Cells a hole can take: the comb inside the low outer ring. */
  let holeCells: HexCell[] = []
  /** The meadow cells, where flowers grow; not in `cells`, so no bee takes one as its home. */
  let flowerCells: Cell[] = []

  // Shared geometries; each build gets its own materials (theme colors).
  const cellGeometry = new THREE.CylinderGeometry(HEX * 0.98, HEX * 0.98, 1, 6)
  const holeGeometry = new THREE.CylinderGeometry(HEX * 0.7, HEX * 0.7, 0.06, 6)
  const honeyGeometry = new THREE.CylinderGeometry(HEX * 0.64, HEX * 0.64, 0.05, 6)
  const clouds: THREE.Mesh[] = []
  // Thought dots: small voxel balls on the bee's grid. Only the geometry is
  // kept; each bee draws it with its own flat material.
  const dotMesh = voxelMesh(thoughtDotVoxels().map(([x, y, z]) => [x, y, z, new THREE.Color(0xffffff)] as Voxel), BEE_VOXEL)
  ;(dotMesh.material as THREE.Material).dispose()
  const dotGeometry = dotMesh.geometry
  const particleGeometry = new THREE.BoxGeometry(0.07, 0.07, 0.07)

  // -------------------------------------------------------------------------
  // Floor, holes, flowers
  // -------------------------------------------------------------------------

  /** True in the dark theme: some shades flip so they keep contrast. */
  function isDarkTheme(): boolean {
    return color('--background').getHSL({ h: 0, s: 0, l: 0 }).l < 0.4
  }

  /** Dark stripes and eyes rim of the bee: they must stand out on the floor. */
  function inkColor(): THREE.Color {
    return isDarkTheme()
      ? color('--background').lerp(color('--foreground'), 0.22)
      : color('--foreground').lerp(color('--background'), 0.1)
  }

  function buildFloor(): void {
    cells.clear()
    // The app's muted surface, tinted toward the accent: on brand, and lighter
    // than the page background so the comb reads in the dark theme.
    const base = color('--muted')
    const tint = color('--accent-dim')
    const shades = [base.clone().lerp(tint, 0.14), base.clone().lerp(tint, 0.24), base.clone().lerp(tint, 0.34)]
    const comb = combCells(inComb, COMB_REACH)
    for (const { cell: [q, r], rim } of comb) {
      const h = cellHeight(q, r)
      const mesh = new THREE.Mesh(cellGeometry, new THREE.MeshLambertMaterial({ color: shades[Math.abs(q * 3 + r) % shades.length], flatShading: true }))
      const pos = axialToWorld(q, r)
      mesh.scale.y = h
      mesh.position.set(pos.x, h / 2 - (rim ? 0.25 : 0), pos.z)
      mesh.receiveShadow = true
      mesh.castShadow = true
      world.add(mesh)
      cells.set(`${q},${r}`, { q, r, top: mesh.position.y + h / 2, pos })
    }
    // Holes anywhere inside the rim.
    holeCells = comb.filter((c) => !c.rim).map((c) => c.cell)
    // The meadow: grass cells, lower than the comb, in the app's green.
    const grass = color('--cat-green')
    const grassShades = [base.clone().lerp(grass, 0.16), base.clone().lerp(grass, 0.22), base.clone().lerp(grass, 0.28)]
    flowerCells = meadowCells(inMeadow, inComb, COMB_REACH + 4).map(([q, r]) => {
      const h = 0.3 + (Math.abs(q * 7 + r * 13) % 3) * 0.05
      const mesh = new THREE.Mesh(cellGeometry, new THREE.MeshLambertMaterial({ color: grassShades[Math.abs(q * 3 + r) % grassShades.length], flatShading: true }))
      const pos = axialToWorld(q, r)
      mesh.scale.y = h
      mesh.position.set(pos.x, h / 2 - 0.15, pos.z)
      mesh.receiveShadow = true
      mesh.castShadow = true
      world.add(mesh)
      return { q, r, top: mesh.position.y + h / 2, pos }
    })
  }

  /**
   * The hole of a main bee, made on first use. It keeps its cell while the
   * bee lives (see hive-layout for the rules).
   */
  function holeFor(view: BeeView): Hole {
    const existing = holes.get(view.sessionId)
    if (existing) return existing
    const placed = [...holes.values()].map((h) => ({ cell: [h.q, h.r] as const, project: h.project }))
    // Every cell taken (37+ bees): share one, the same each time.
    const [q, r] = pickHoleCell(holeCells, placed, view.project, view.sessionId, screenGap) ?? holeCells[hashString(view.sessionId) % holeCells.length]
    const cell = cells.get(`${q},${r}`) as Cell
    const group = new THREE.Group()
    group.position.set(cell.pos.x, cell.top, cell.pos.z)
    const hole = new THREE.Mesh(holeGeometry, new THREE.MeshLambertMaterial({ color: color('--background').lerp(new THREE.Color(0x000000), 0.45) }))
    hole.position.y = 0.01
    group.add(hole)
    const amber = color('--cat-amber')
    const honey = new THREE.Mesh(honeyGeometry, new THREE.MeshLambertMaterial({ color: amber, emissive: amber.clone().multiplyScalar(0.35) }))
    honey.position.y = 0.04
    honey.visible = false
    group.add(honey)
    const sign = document.createElement('div')
    sign.className = 'hive-cell-sign'
    sign.textContent = view.project.replace(/\/+$/, '').split('/').pop() || view.project
    const signObject = new CSS2DObject(sign)
    // At the hole's front edge, hanging down from it, so it covers neither the honey nor the bee.
    // The camera looks from +x +z, so the front edge is along (1, 0, 1).
    // WHY center, not a CSS transform: CSS2DRenderer writes the element's transform every frame.
    signObject.position.set(HEX * 0.53, 0, HEX * 0.53)
    signObject.center.set(0.5, 0)
    group.add(signObject)
    world.add(group)
    const entry: Hole = { project: view.project, q, r, center: group.position.clone(), honey, shownFill: 0, lastCompactionAt: undefined, group }
    holes.set(view.sessionId, entry)
    return entry
  }

  function removeHole(sessionId: string): void {
    const hole = holes.get(sessionId)
    if (!hole) return
    world.remove(hole.group)
    disposeTree(hole.group)
    holes.delete(sessionId)
  }

  function flowerFor(server: string): Flower {
    const existing = flowers.get(server)
    if (existing) return existing
    // On the meadow, nearest to the comb first; when the meadow is full, flowers share cells.
    const free = pickFlowerCell(flowerCells.map(({ q, r }) => [q, r] as const), [...flowers.values()].map((f) => f.cell), fromComb)
    const cell = (free && flowerCells.find(({ q, r }) => q === free[0] && r === free[1])) || flowerCells[flowers.size % flowerCells.length]
    const petal = color(serverToken(server))
    const stem = color('--cat-green')
    const center = color('--cat-amber')
    const voxels: Voxel[] = [[0, 0, 0, stem], [0, 1, 0, stem], [1, 1, 0, stem], [0, 2, 0, stem], [0, 3, 0, center]]
    for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) voxels.push([x, 3, z, petal])
    const mesh = voxelMesh(voxels, 0.17)
    mesh.position.set(cell.pos.x, cell.top + 0.08, cell.pos.z)
    const sign = document.createElement('div')
    sign.className = 'hive-flower-sign'
    sign.textContent = server
    mesh.add(new CSS2DObject(sign))
    world.add(mesh)
    const flower: Flower = { pos: new THREE.Vector3(cell.pos.x, cell.top + 0.75, cell.pos.z), mesh, cell: [cell.q, cell.r] }
    flowers.set(server, flower)
    return flower
  }

  /** Voxel clouds above the floor; the weather decides how many show. */
  function buildClouds(): void {
    clouds.length = 0
    const white = color('--foreground').lerp(new THREE.Color(0xffffff), 0.7)
    const shape: Array<[number, number, number]> = [
      [-1, 0, 0], [0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 0, -1], [1, 0, -1],
    ]
    for (let i = 0; i < CLOUDS.rain; i++) {
      const cloud = voxelMesh(shape.map(([x, y, z]) => [x, y, z, white] as Voxel), 0.42)
      cloud.castShadow = false
      ;(cloud.material as THREE.MeshLambertMaterial).transparent = true
      ;(cloud.material as THREE.MeshLambertMaterial).opacity = 0.85
      cloud.position.set(-6 + i * 3.1, 5.2 + (i % 2) * 0.6, -3 + ((i * 7) % 5) * 1.4)
      cloud.visible = false
      world.add(cloud)
      clouds.push(cloud)
    }
  }

  function updateWeather(weather: Weather, dt: number): void {
    const shown = CLOUDS[weather]
    const tint = weather === 'rain' ? 0.55 : 1
    clouds.forEach((cloud, i) => {
      cloud.visible = i < shown
      ;(cloud.material as THREE.MeshLambertMaterial).color.setScalar(tint)
      if (!reduced) {
        cloud.position.x += dt * 0.25
        if (cloud.position.x > 9) cloud.position.x = -9
      }
      if (weather === 'rain' && cloud.visible && !reduced && Math.random() < dt * 10) {
        const drop = cloud.position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 1.6, -0.2, (Math.random() - 0.5) * 1.2))
        rain(drop)
      }
    })
  }

  function rain(position: THREE.Vector3): void {
    const mesh = new THREE.Mesh(particleGeometry, new THREE.MeshBasicMaterial({ color: color('--cat-blue'), transparent: true }))
    mesh.scale.set(0.5, 2.5, 0.5)
    mesh.position.copy(position)
    world.add(mesh)
    particles.push({ mesh, velocity: new THREE.Vector3(0, -6, 0), life: 0.9, max: 0.9 })
  }

  // -------------------------------------------------------------------------
  // Bees
  // -------------------------------------------------------------------------

  /**
   * A new bee mesh with its wings, items, effects and plate.
   *
   * @param sessionId - The bee's session; a click on it picks this id
   * @param token     - Color token of the stripes and fuzz (the profile's color)
   */
  function makeBee(sessionId: string, token: string): BeeObject {
    const stripe = color(token)
    const ink = inkColor()
    const white = new THREE.Color(0xffffff)
    const roleColors: Record<BeeRole, THREE.Color> = {
      stripe,
      ink,
      fuzz: stripe.clone().lerp(ink, 0.4),
      eye: new THREE.Color(0x15131d),
      shine: white,
      gold: color('--cat-lime'),
      wing: white,
      vein: color('--muted-foreground').lerp(white, 0.5),
    }
    const shade = ([x, y, z, role]: [number, number, number, BeeRole]): Voxel => {
      const noise = role === 'fuzz' ? 0.12 : role === 'stripe' || role === 'ink' ? 0.05 : 0
      return [x, y, z, roleColors[role].clone().offsetHSL(0, 0, voxelJitter(x, y, z, noise))]
    }

    const root = new THREE.Group()
    const body = new THREE.Group()
    root.add(body)
    const mesh = voxelMesh(beeVoxels().map(shade), BEE_VOXEL)
    mesh.userData.sessionId = sessionId
    body.add(mesh)

    const wings = ([-1, 1] as const).map((side) => {
      const pivot = new THREE.Group()
      // On top of the thorax (bee grid x 3, top y 10).
      pivot.position.set(3 * BEE_UNIT, 10 * BEE_UNIT, side * 2 * BEE_UNIT)
      const wing = voxelMesh(wingVoxels(side).map(shade), BEE_VOXEL)
      const material = wing.material as THREE.MeshLambertMaterial
      // See-through; no depth write, so the body shows through both wings.
      material.transparent = true
      material.opacity = WING_OPACITY
      material.depthWrite = false
      wing.castShadow = false
      pivot.add(wing)
      body.add(pivot)
      return { pivot, side, material }
    })

    const hand = new THREE.Group()
    // By the front legs, on the side that faces the camera.
    hand.position.set(0.525, 0.075, 0.39)
    body.add(hand)
    const items: Partial<Record<string, THREE.Mesh>> = {}
    const handle = color('--muted-foreground')
    const light = new THREE.Color(0xf5f5f4)
    for (const family of FAMILY_ORDER) {
      const style = familyStyle(family)
      const main = color(style.token)
      const item = voxelMesh(ITEM_SHAPES[style.item].map(([x, y, z, role]) =>
        [x, y, z, role === 'main' ? main : role === 'handle' ? handle : light] as Voxel), 0.12)
      item.visible = false
      hand.add(item)
      items[family] = item
    }

    const thought = new THREE.Group()
    thought.position.set(0.1, 1.0, 0)
    const dotMaterial = new THREE.MeshBasicMaterial({ color: color('--foreground') })
    const dots = [0, 1, 2].map((i) => {
      const dot = new THREE.Mesh(dotGeometry, dotMaterial)
      dot.position.set((i - 1) * 0.2, i * 0.07, 0)
      thought.add(dot)
      return dot
    })
    body.add(thought)

    const warning = color('--status-warning')
    const marker = voxelMesh([[0, 0, 0, warning], [0, 2, 0, warning], [0, 3, 0, warning], [0, 4, 0, warning]], 0.21)
    // Self-lit: the loudest signal must not depend on the light angle.
    ;(marker.material as THREE.Material).dispose()
    marker.material = new THREE.MeshBasicMaterial({ vertexColors: true })
    marker.position.set(0.1, 0.95, 0)
    body.add(marker)

    const crown = voxelMesh(crownVoxels().map(shade), BEE_VOXEL)
    crown.visible = false
    body.add(crown)

    // Side-on to the camera, so the stripes and the held item show.
    body.rotation.y = Math.PI / 4

    const plate = document.createElement('div')
    plate.className = 'hive-plate'
    plate.addEventListener('click', () => options.onPick(sessionId))
    const plateObject = new CSS2DObject(plate)
    plateObject.position.set(0, 1.95, 0)
    root.add(plateObject)

    world.add(root)
    return {
      token, root, body, mesh, wings, hand, items, thought, dots, marker, crown, plate,
      plateText: '', flight: null, returning: null, wasError: false, opacity: 1,
    }
  }

  function removeBee(sessionId: string): void {
    const bee = bees.get(sessionId)
    if (!bee) return
    world.remove(bee.root)
    disposeTree(bee.root)
    bees.delete(sessionId)
  }

  function burst(position: THREE.Vector3, token: string, count: number, speed = 1.4, life = 0.8): void {
    if (reduced) return
    const tint = color(token)
    for (let i = 0; i < count; i++) {
      const mesh = new THREE.Mesh(particleGeometry, new THREE.MeshBasicMaterial({ color: tint, transparent: true }))
      mesh.position.copy(position)
      world.add(mesh)
      particles.push({
        mesh,
        velocity: new THREE.Vector3((Math.random() - 0.5) * speed, Math.random() * speed, (Math.random() - 0.5) * speed),
        life,
        max: life,
      })
    }
  }

  function updateParticles(dt: number): void {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i]
      p.life -= dt
      p.velocity.y -= 2.2 * dt
      p.mesh.position.addScaledVector(p.velocity, dt)
      ;(p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, p.life / p.max)
      if (p.life <= 0) {
        world.remove(p.mesh)
        ;(p.mesh.material as THREE.Material).dispose()
        particles.splice(i, 1)
      }
    }
  }

  /**
   * Pose one bee for this frame from its view.
   *
   * @param home   - Where it hovers: above its hole, or a worker's cell
   * @param origin - A worker's parent hole: where it flies out of and back to
   */
  function poseBee(view: BeeView, bee: BeeObject, home: THREE.Vector3, origin: THREE.Vector3 | null, t: number, dt: number): void {
    const hover = origin ? WORKER_HOVER : HOVER
    const bob = reduced ? 0 : Math.sin(t * 2.2 + hashString(view.sessionId) % 7) * 0.06
    let position = home.clone().add(new THREE.Vector3(0, hover + bob, 0))
    let scale = origin ? WORKER_SCALE : 1
    const arcUp = (k: number) => new THREE.Vector3(0, Math.sin(k * Math.PI) * 1.2, 0)

    if (view.phase === 'entering') {
      const k = view.phaseProgress
      if (origin) {
        position = origin.clone().lerp(home, k).add(new THREE.Vector3(0, 0.3 + k * (hover - 0.3), 0)).add(arcUp(k))
      } else {
        position = home.clone().add(new THREE.Vector3(0, -0.5 + k * (hover + 0.5), 0))
        scale = 0.3 + 0.7 * k
      }
    } else if (view.phase === 'leaving') {
      const k = view.phaseProgress
      if (origin) {
        position = home.clone().lerp(origin, k).add(new THREE.Vector3(0, hover - k * (hover - 0.2), 0)).add(arcUp(k))
      } else {
        position = home.clone().add(new THREE.Vector3(0, hover - k * (hover + 0.6), 0))
        scale = 1 - 0.7 * k
      }
    } else if (view.activity === 'waiting') {
      position = home.clone().add(new THREE.Vector3(0.55, 0.22, 0.3))
    }

    // MCP: fly out of the hive to the server's flower, stay while the tool shows, fly back.
    const tool = view.phase === 'present' ? view.tool : undefined
    if (tool?.family === 'MCP' && tool.server) {
      const flower = flowerFor(tool.server).pos
      if (!bee.flight || bee.flight.toolId !== tool.id) {
        const from = bee.root.position.clone()
        bee.flight = { toolId: tool.id, server: tool.server, start: t, from, seconds: flightSeconds(from.distanceTo(flower)) }
        bee.returning = null
      }
      const k = Math.min(1, (t - bee.flight.start) / bee.flight.seconds)
      position = bee.flight.from.clone().lerp(flower, k).add(arcUp(k)).add(new THREE.Vector3(0, bob, 0))
      if (k >= 1 && Math.random() < dt * 8) burst(flower.clone(), '--cat-amber', 1, 0.6, 0.7)
    } else if (bee.flight) {
      const from = bee.root.position.clone()
      bee.returning = { start: t, from, seconds: flightSeconds(from.distanceTo(position)) }
      bee.flight = null
    }
    if (bee.returning) {
      const k = Math.min(1, (t - bee.returning.start) / bee.returning.seconds)
      position = bee.returning.from.clone().lerp(position, k).add(arcUp(k))
      if (k >= 1) bee.returning = null
    }

    bee.root.position.copy(position)
    bee.root.scale.setScalar(scale)

    const flap = reduced ? 0.25 : view.activity === 'waiting' ? Math.sin(t * 4) * 0.25 : Math.sin(t * 38) * 0.7
    for (const wing of bee.wings) wing.pivot.rotation.x = wing.side * flap

    if (view.error && !bee.wasError) burst(position.clone().add(new THREE.Vector3(0, 0.3, 0)), '--destructive', 14, 1.6)
    bee.wasError = view.error
    bee.body.position.x = view.error && !reduced ? Math.sin(t * 60) * 0.05 : 0

    const present = view.phase === 'present'
    bee.thought.visible = present && view.activity === 'thinking'
    bee.dots.forEach((dot, i) => dot.scale.setScalar(reduced ? 1 : 0.6 + 0.5 * Math.max(0, Math.sin(t * 4 - i * 0.7))))
    bee.marker.visible = present && view.activity === 'waiting'
    bee.marker.position.y = 0.95 + (reduced ? 0 : Math.abs(Math.sin(t * 3.5)) * 0.22)
    bee.crown.visible = view.skills.length > 0
    fadeBee(bee, view.activity === 'waiting' ? IDLE_BEE_OPACITY : 1)

    const shown = present && tool ? tool.family === 'Ask' ? 'Other' : tool.family : null
    for (const [family, item] of Object.entries(bee.items)) if (item) item.visible = family === shown
    bee.hand.rotation.set(0, 0, 0)
    if (shown && !reduced) {
      const item = familyStyle(shown).item
      if (item === 'hammer') {
        const swing = Math.sin(t * 9)
        bee.hand.rotation.z = -0.9 * Math.max(0, swing)
        if (swing > 0.97 && Math.random() < 0.5) burst(bee.hand.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0.1, 0.35, 0)), familyStyle('Shell').token, 3, 1.1, 0.4)
      } else if (item === 'brush') {
        bee.hand.rotation.x = Math.sin(t * 6) * 0.6
        if (Math.random() < dt * 6) burst(bee.hand.getWorldPosition(new THREE.Vector3()), familyStyle('Edit').token, 1, 0.5, 0.9)
      } else if (item === 'book' || item === 'scroll') {
        bee.hand.rotation.y = Math.sin(t * 2) * 0.4
      } else if (item === 'globe') {
        bee.hand.rotation.y = t * 2.5
      } else if (item === 'horn') {
        bee.hand.rotation.z = 0.3 + Math.sin(t * 5) * 0.15
      } else {
        bee.hand.rotation.z = Math.sin(t * 5) * 0.4
      }
    }

    const html = plateHtml(view)
    if (html !== bee.plateText) {
      bee.plate.innerHTML = html
      bee.plateText = html
    }
    bee.plate.classList.toggle('is-worker', view.worker)
    bee.plate.classList.toggle('is-waiting', present && view.activity === 'waiting')
  }

  /**
   * Set the opacity of the bee's body, wings, crown and held items. The "!",
   * the thought cloud and the name plate keep theirs.
   *
   * WHY: a bee that works stands out from the ones that wait, and the "!"
   * of a waiting bee stays the loudest thing on the comb.
   */
  function fadeBee(bee: BeeObject, opacity: number): void {
    if (bee.opacity === opacity) return
    bee.opacity = opacity
    for (const part of [bee.mesh, bee.crown, ...Object.values(bee.items)]) {
      const material = part?.material as THREE.MeshLambertMaterial | undefined
      if (!material) continue
      material.transparent = opacity < 1
      material.opacity = opacity
      // A change of transparent needs a new shader program.
      material.needsUpdate = true
    }
    for (const wing of bee.wings) wing.material.opacity = WING_OPACITY * opacity
  }

  // -------------------------------------------------------------------------
  // Theme, size, input
  // -------------------------------------------------------------------------

  function rebuild(): void {
    for (const id of [...bees.keys()]) removeBee(id)
    for (const p of particles.splice(0)) (p.mesh.material as THREE.Material).dispose()
    for (const child of [...world.children]) {
      world.remove(child)
      disposeTree(child)
    }
    holes.clear()
    flowers.clear()
    color = createPalette(document.documentElement)
    hemisphere.color = color('--foreground').lerp(new THREE.Color(0xffffff), 0.6)
    hemisphere.groundColor = color('--background')
    hemisphere.intensity = isDarkTheme() ? 1.7 : 1.1
    sun.intensity = isDarkTheme() ? 2.0 : 1.5
    buildFloor()
    buildClouds()
  }
  const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
  darkQuery.addEventListener('change', rebuild)
  rebuild()

  function resize(): void {
    const width = container.clientWidth
    const height = container.clientHeight
    if (!width || !height) return
    renderer.setSize(width, height)
    labels.setSize(width, height)
    const aspect = width / height
    const halfHeight = Math.max(VIEW_HALF_HEIGHT, VIEW_MIN_HALF_WIDTH / aspect)
    camera.left = -halfHeight * aspect
    camera.right = halfHeight * aspect
    camera.top = halfHeight
    camera.bottom = -halfHeight
    camera.updateProjectionMatrix()
  }
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(container)
  resize()

  const raycaster = new THREE.Raycaster()
  const pointer = new THREE.Vector2()
  let drag: { x: number; y: number; moved: boolean } | null = null
  const onPointerDown = (event: PointerEvent) => { drag = { x: event.clientX, y: event.clientY, moved: false } }
  const onPointerUp = (event: PointerEvent) => {
    if (drag && !drag.moved && event.target === renderer.domElement) {
      const rect = renderer.domElement.getBoundingClientRect()
      pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1)
      raycaster.setFromCamera(pointer, camera)
      const hit = raycaster.intersectObjects([...bees.values()].map((bee) => bee.mesh), false)[0]
      const sessionId = hit?.object.userData.sessionId
      if (typeof sessionId === 'string') options.onPick(sessionId)
    }
    drag = null
  }
  const onPointerMove = (event: PointerEvent) => {
    if (!drag) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true
    if (!drag.moved) return
    const perPixel = (camera.right - camera.left) / container.clientWidth / camera.zoom
    target.addScaledVector(new THREE.Vector3(1, 0, -1).normalize(), -dx * perPixel)
    target.addScaledVector(new THREE.Vector3(-1, 0, -1).normalize(), dy * perPixel * 1.4)
    placeCamera()
    drag.x = event.clientX
    drag.y = event.clientY
  }
  const onWheel = (event: WheelEvent) => {
    event.preventDefault()
    camera.zoom = Math.min(2.4, Math.max(0.6, camera.zoom * (event.deltaY > 0 ? 0.9 : 1.1)))
    camera.updateProjectionMatrix()
  }
  renderer.domElement.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointermove', onPointerMove)
  renderer.domElement.addEventListener('wheel', onWheel, { passive: false })

  // -------------------------------------------------------------------------
  // Loop
  // -------------------------------------------------------------------------

  // Timer replaces the deprecated THREE.Clock. Without connect() it adds no
  // listener, so it needs no dispose; it counts time like Clock did.
  const timer = new THREE.Timer()
  let frameId = 0
  function frame(): void {
    if (disposed) return
    frameId = requestAnimationFrame(frame)
    const dt = Math.min(0.05, timer.update().getDelta())
    // Hidden tab or paused: no work.
    if (document.hidden || paused) return
    const t = timer.getElapsed()

    const views = options.getViews()
    const profiles = options.getProfiles()
    // Every server in the legend has a flower, also before a bee flies to it.
    for (const server of options.getServers()) flowerFor(server)
    const seen = new Set<string>()
    const perParent = new Map<string, number>()
    // Main bees first: a worker flies out of its parent's hole.
    const ordered = [...views].sort((a, b) => Number(a.worker) - Number(b.worker) || a.sessionId.localeCompare(b.sessionId))
    for (const view of ordered) {
      seen.add(view.sessionId)
      const parentHole = view.worker ? holes.get(view.parentSessionId ?? '') : undefined
      let home: THREE.Vector3
      let origin: THREE.Vector3 | null = null
      if (parentHole) {
        // A worker takes the next neighbor cell of its parent's hole.
        const index = perParent.get(view.parentSessionId ?? '') ?? 0
        perParent.set(view.parentSessionId ?? '', index + 1)
        const [dq, dr] = NEIGHBORS[index % NEIGHBORS.length]
        const cell = cells.get(`${parentHole.q + dq},${parentHole.r + dr}`)
        home = cell ? new THREE.Vector3(cell.pos.x, cell.top, cell.pos.z) : parentHole.center.clone()
        origin = parentHole.center.clone()
      } else {
        // Each main bee over its own hole (a worker with no parent bee gets one too).
        home = holeFor(view).center.clone()
      }
      // A bee whose color changed (the profile list loaded) is made again in the new color.
      const token = profileToken(view.profile, profiles)
      let bee = bees.get(view.sessionId)
      if (bee && bee.token !== token) {
        removeBee(view.sessionId)
        bee = undefined
      }
      if (!bee) {
        bee = makeBee(view.sessionId, token)
        bees.set(view.sessionId, bee)
      }
      poseBee(view, bee, home, origin, t, dt)
    }
    for (const id of [...bees.keys()]) if (!seen.has(id)) removeBee(id)
    for (const id of [...holes.keys()]) if (!seen.has(id)) removeHole(id)

    const viewById = new Map(views.map((v) => [v.sessionId, v]))
    for (const [sessionId, hole] of holes) {
      const view = viewById.get(sessionId)
      if (!view) continue

      // Honey: the bee's context fill; a compaction drains it.
      const fill = view.contextFill
      const compaction = view.lastCompactionAt
      if (hole.lastCompactionAt === undefined) {
        hole.lastCompactionAt = compaction
        hole.shownFill = fill ?? 0
      } else if (compaction && compaction !== hole.lastCompactionAt) {
        hole.lastCompactionAt = compaction
        hole.shownFill = 1
        burst(hole.center.clone().add(new THREE.Vector3(0, 0.3, 0)), '--cat-amber', 18, 1.2)
      }
      hole.honey.visible = fill !== undefined
      hole.shownFill += ((fill ?? 0) - hole.shownFill) * Math.min(1, dt * (reduced ? 10 : 1.5))
      const size = 0.15 + 0.85 * hole.shownFill
      hole.honey.scale.set(size, 1, size)
      const glow = fill !== undefined && fill >= HONEY_GLOW_FILL && !reduced ? 0.35 + 0.3 * Math.sin(t * 5) : 0.35
      ;(hole.honey.material as THREE.MeshLambertMaterial).emissive = color('--cat-amber').multiplyScalar(glow)
    }
    updateWeather(options.getWeather(), dt)
    updateParticles(dt)
    renderer.render(scene, camera)
    labels.render(scene, camera)
  }
  frame()

  return {
    setReducedMotion(on) { reduced = on },
    setPaused(on) { paused = on },
    dispose() {
      disposed = true
      cancelAnimationFrame(frameId)
      darkQuery.removeEventListener('change', rebuild)
      resizeObserver.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointermove', onPointerMove)
      renderer.domElement.removeEventListener('wheel', onWheel)
      for (const child of [...world.children]) disposeTree(child)
      for (const geometry of [cellGeometry, holeGeometry, honeyGeometry, dotGeometry, particleGeometry]) geometry.dispose()
      renderer.dispose()
      renderer.domElement.remove()
      labels.domElement.remove()
    },
  }
}
