import {
  multiplyRotation,
  transformMatrix,
  type Quaternion,
  type Vector,
} from '../assets/transforms'
import { orderConstraints } from './constraints'
import { property, unit, type Property } from './property'

type WorldWriter = Pick<WorldLink, 'id' | 'owner' | 'source' | 'priority'>

/** Property IDs name local TRS channels in the motion program. Parent IDs name nodes. */
export interface TransformBinding {
  readonly id: string
  readonly parent: string | null
  readonly position: string
  readonly rotation: string
  readonly scale: string
  /** For a parented transform, convert this projected world scale to local scale. */
  readonly scaleGuide?: WorldWriter
}

export interface WorldLink {
  readonly id: string
  readonly owner: string
  readonly priority: number
  readonly source: string
  readonly target: string
  /** An animated switch supersedes the stored enabled state while it has a value. */
  readonly gate?: string
  readonly enabled: boolean
  readonly positionOffset?: Vector
  readonly rotationOffset?: Quaternion
  readonly scaleOffset?: Vector
  /** Unity projects the world basis onto its rotation axes even under shear. */
  readonly scaleMode?: 'aligned' | 'projected'
  /** Feed the scale result to the target guide before local compensation. */
  readonly scaleToGuide?: boolean
}

export interface WorldGraph {
  readonly nodes: readonly TransformBinding[]
  readonly links: readonly WorldLink[]
  /** Unity carries each ancestor's local scale signs into descendant rotations. */
  readonly reflectRotations?: boolean
}

export interface WorldIssue {
  readonly id: string
  readonly target: string
  readonly reason: 'cycle' | 'missing-input' | 'singular-parent' | 'ambiguous-scale'
  readonly path?: readonly string[]
}

interface Basis {
  matrix: Float64Array
  rotation: Quaternion
}

interface World extends Basis {
  signs: Vector
}

// Conjugating a rotation by the diagonal sign matrix is its own inverse.
// The signs compose independently of shear, even when a projection crosses zero.
function reflect(q: Quaternion, signs: Vector): Quaternion {
  if (signs === ones) return q
  const [x, y, z] = signs
  return [q[0] * y * z, q[1] * x * z, q[2] * x * y, q[3]]
}

function inheritSigns(scale: Vector, parent: Vector): Vector {
  if (scale[0] >= 0 && scale[1] >= 0 && scale[2] >= 0) return parent
  const sign = (i: 0 | 1 | 2) => (scale[i] < 0 ? -parent[i] : parent[i])
  return [sign(0), sign(1), sign(2)]
}

function vector(v: Property | undefined): Vector | undefined {
  if (v === undefined) return
  if (typeof v !== 'object' || v.length !== 3) throw new TypeError('Expected a transform vector')
  return v
}
function quaternion(v: Property | undefined): Quaternion | undefined {
  if (v === undefined) return
  if (typeof v !== 'object' || v.length !== 4) throw new TypeError('Expected a transform rotation')
  return v
}

function point(m: Float64Array, [x, y, z]: Vector): Vector {
  const axis = (i: number) => m[i]! * x + m[i + 4]! * y + m[i + 8]! * z + m[i + 12]!
  return [axis(0), axis(1), axis(2)]
}
function column(m: Float64Array, i: number): Vector {
  return [m[i]!, m[i + 1]!, m[i + 2]!]
}
function cross([x, y, z]: Vector, [a, b, c]: Vector): Vector {
  return [y * c - z * b, z * a - x * c, x * b - y * a]
}
function dot([x, y, z]: Vector, [a, b, c]: Vector) {
  return x * a + y * b + z * c
}

/** Invert the full linear part, including shear inherited from non-uniform scale. */
function localPoint(m: Float64Array, [x, y, z]: Vector): Vector | undefined {
  const a = column(m, 0),
    b = column(m, 4),
    c = column(m, 8)
  const u = cross(b, c),
    v = cross(c, a),
    w = cross(a, b)
  const det = dot(a, u)
  const norm = Math.max(...a.map(Math.abs), ...b.map(Math.abs), ...c.map(Math.abs))
  const cof = Math.max(...u.map(Math.abs), ...v.map(Math.abs), ...w.map(Math.abs))
  if (Math.abs(det) <= norm * cof * 2 ** -23) return
  const p: Vector = [x - m[12]!, y - m[13]!, z - m[14]!]
  return [dot(u, p) / det, dot(v, p) / det, dot(w, p) / det]
}

const ones: Vector = [1, 1, 1]
// diag(R^T M) keeps the sign of each axis. A generic scale constraint still
// requires an aligned basis unless its source format specifies a projection.
function worldScale({ matrix, rotation }: Basis, mode: WorldLink['scaleMode']): Vector | undefined {
  const basis = transformMatrix({ id: 'axes', position: [0, 0, 0], rotation, scale: ones })
  const scale: number[] = []
  for (const i of [0, 4, 8]) {
    const axis = column(basis, i),
      actual = column(matrix, i)
    if (
      mode !== 'projected' &&
      Math.hypot(...cross(axis, actual)) > Math.hypot(...actual) * 2 ** -23
    )
      return
    scale.push(dot(axis, actual))
  }
  return [scale[0]!, scale[1]!, scale[2]!]
}

// Reflection and rotation can cancel a projection even for an invertible matrix.
function singularScale(scale: Vector, matrix: Float64Array) {
  return scale.some((v, i) => Math.abs(v) <= Math.hypot(...column(matrix, i * 4)) * 2 ** -23)
}

// Each projected column is linear in its own local scale. Solving with unit
// columns avoids feeding the previous frame back into a seek or a paused pose.
function guideScale(
  parent: World,
  rotation: Quaternion,
  worldRotation: Quaternion,
  goal: Vector,
): Vector | undefined {
  const matrix = transformMatrix(
    { id: 'guide', position: [0, 0, 0], rotation, scale: ones },
    parent.matrix,
  )
  const divisor = worldScale({ matrix, rotation: worldRotation }, 'projected')!
  if (singularScale(divisor, matrix)) return
  return [goal[0] / divisor[0], goal[1] / divisor[1], goal[2] / divisor[2]]
}

function prepare(link: WorldLink): WorldLink {
  const { positionOffset, rotationOffset, scaleOffset } = link
  if (!positionOffset && !rotationOffset && !scaleOffset)
    throw new Error('Empty world constraint ' + link.id)
  return {
    ...link,
    ...(positionOffset && { positionOffset: vector(property(positionOffset))! }),
    ...(rotationOffset && { rotationOffset: quaternion(property(rotationOffset))! }),
    ...(scaleOffset && { scaleOffset: vector(property(scaleOffset))! }),
  }
}

type Parent = { source: string; target: string }
type Write = (link: WorldWriter, target: string, value: Property) => void

/** Hierarchy edges always outrank constraints. Build world matrices after all incoming writes. */
export function worldSolver(graph: WorldGraph) {
  const { reflectRotations } = graph
  const nodes = new Map<string, TransformBinding>()
  const hierarchy: Parent[] = []
  const channels = new Set<string>()
  for (const node of graph.nodes) {
    if (!node.id || nodes.has(node.id)) throw new Error('Invalid transform ID ' + node.id)
    const binding = { ...node }
    const fields = [node.position, node.rotation, node.scale]
    if (node.scaleGuide) {
      if (node.parent === null) throw new Error('Unparented scale guide ' + node.id)
      binding.scaleGuide = { ...node.scaleGuide }
      fields.push(node.scaleGuide.source)
    }
    nodes.set(node.id, binding)
    if (node.parent !== null) hierarchy.push({ source: node.parent, target: node.id })
    for (const id of fields) {
      if (!id || channels.has(id)) throw new Error('Invalid transform channel ' + id)
      channels.add(id)
    }
  }
  const links = graph.links.map(prepare).sort((a, b) => a.priority - b.priority)
  for (const edge of [...hierarchy, ...links])
    if (!nodes.has(edge.source) || !nodes.has(edge.target))
      throw new Error('Missing world constraint endpoint')
  function plan(active: readonly WorldLink[]) {
    const order = orderConstraints<WorldLink | Parent>([...active, ...hierarchy])
    const conflicts = order.conflicts.map(({ link, path }): WorldIssue => {
      if (!('id' in link)) throw new Error('Cyclic transform hierarchy')
      return { id: link.id, target: link.target, reason: 'cycle', path }
    })
    return { ...order, conflicts }
  }
  let previous: WorldLink[] = []
  let order = plan(previous)
  return (
    values: ReadonlyMap<string, Property>,
    write: Write,
    held?: (id: string, target: string) => Property | undefined,
  ) => {
    const active = links.filter((link) => {
      const flag = link.gate === undefined ? undefined : values.get(link.gate)
      if (flag === undefined) return link.enabled
      if (typeof flag !== 'boolean') throw new Error('Invalid constraint switch ' + link.gate)
      return flag
    })
    if (previous.length !== active.length || active.some((link, i) => link !== previous[i])) {
      order = plan(active)
      previous = active
    }
    const worlds = new Map<string, World>()
    const issues = [...order.conflicts]
    for (const id of order.nodes) {
      const node = nodes.get(id)!
      const parent = node.parent === null ? undefined : worlds.get(node.parent)
      if (node.parent !== null && !parent) {
        issues.push({ id, target: id, reason: 'missing-input' })
        continue
      }
      let scaleWritten = false
      for (const link of order.groups.get(id) ?? []) {
        if (!('id' in link)) continue
        if (held) {
          const replay = (target: string) => {
            const value = held(link.id, target)
            if (value !== undefined) write(link, target, value)
            return value !== undefined
          }
          if (link.positionOffset) replay(node.position)
          if (link.rotationOffset) replay(node.rotation)
          if (link.scaleOffset) {
            const target =
              link.scaleToGuide && node.scaleGuide ? node.scaleGuide.source : node.scale
            if (replay(target)) scaleWritten = target === node.scale
          }
          continue
        }
        const source = worlds.get(link.source)
        if (!source) {
          issues.push({ id: link.id, target: id, reason: 'missing-input' })
          continue
        }
        if (link.positionOffset) {
          const world = point(source.matrix, link.positionOffset)
          const local = parent ? localPoint(parent.matrix, world) : world
          if (local) write(link, node.position, local)
          else issues.push({ id: link.id, target: node.position, reason: 'singular-parent' })
        }
        if (link.rotationOffset) {
          let rotation = multiplyRotation(source.rotation, link.rotationOffset)
          if (parent) {
            const [x, y, z, w] = parent.rotation
            rotation = reflect(multiplyRotation([-x, -y, -z, w], rotation), parent.signs)
          }
          write(link, node.rotation, rotation)
        }
        if (link.scaleOffset) {
          const a = worldScale(source, link.scaleMode)
          const b = parent ? worldScale(parent, link.scaleMode) : ones
          if (!a || !b) issues.push({ id: link.id, target: node.scale, reason: 'ambiguous-scale' })
          else if (parent && singularScale(b, parent.matrix))
            issues.push({ id: link.id, target: node.scale, reason: 'singular-parent' })
          else {
            const offset = link.scaleOffset
            const axis = (i: 0 | 1 | 2) => (a[i] * offset[i]) / b[i]
            const target =
              link.scaleToGuide && node.scaleGuide ? node.scaleGuide.source : node.scale
            write(link, target, [axis(0), axis(1), axis(2)])
            scaleWritten = target === node.scale
          }
        }
      }
      const position = vector(values.get(node.position))
      const rotation = quaternion(values.get(node.rotation))
      if (!position || !rotation) {
        issues.push({ id, target: id, reason: 'missing-input' })
        continue
      }
      const worldRotation = parent
        ? unit(...multiplyRotation(parent.rotation, reflect(rotation, parent.signs)))
        : rotation
      // An explicit constraint has already supplied the final local scale.
      if (node.scaleGuide && parent && !scaleWritten) {
        const guide = node.scaleGuide
        const goal = vector(values.get(guide.source))
        const local = goal && guideScale(parent, rotation, worldRotation, goal)
        if (local) write(guide, node.scale, local)
        else
          issues.push({
            id: guide.id,
            target: node.scale,
            reason: goal ? 'singular-parent' : 'missing-input',
          })
      }
      const scale = vector(values.get(node.scale))
      if (!scale) {
        issues.push({ id, target: id, reason: 'missing-input' })
        continue
      }
      worlds.set(id, {
        matrix: transformMatrix({ id, position, rotation, scale }, parent?.matrix),
        rotation: worldRotation,
        signs: reflectRotations ? inheritSigns(scale, parent?.signs ?? ones) : ones,
      })
    }
    return issues
  }
}
