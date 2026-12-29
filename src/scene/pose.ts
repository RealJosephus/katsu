import { jointPalette, type Quaternion, type TransformNode } from '../assets/transforms'
import { shapeEvaluator } from './shapes'
import type { GeometryScene } from './geometry'
import type { Point } from './camera'

const zero: Point = [0, 0, 0]

function multiply([x, y, z, w]: Quaternion, [i, j, k, r]: Quaternion): Quaternion {
  return [
    w * i + x * r + y * k - z * j,
    w * j - x * k + y * r + z * i,
    w * k + x * j - y * i + z * r,
    w * r - x * i - y * j - z * k,
  ]
}

/** Intrinsic X, Y, Z offsets after the stored local rotation. */
function relative(source: Quaternion, angles: Point) {
  let result = source
  for (const [axis, angle] of angles.entries()) {
    if (!angle) continue
    const half = (angle * Math.PI) / 360
    const value = Math.sin(half)
    result = multiply(result, [
      axis === 0 ? value : 0,
      axis === 1 ? value : 0,
      axis === 2 ? value : 0,
      Math.cos(half),
    ])
  }
  return result
}

export interface PoseFrame {
  readonly revision: number
  readonly world: Float32Array
  readonly delta?: Float32Array
  readonly normalDelta?: Float32Array
}

/** Session-local pose, independent of GPU lifetime. The source remains immutable. */
export function createPose({ parts }: GeometryScene) {
  let revision = 0
  const rotations = new Map<bigint, Point>()
  const rows = parts.map(({ mesh, rig }) => {
    const evaluate = shapeEvaluator(mesh.vertexCount, mesh.blendShapes)
    const weights = new Float32Array(mesh.blendShapes.channels.length)
    weights.set(rig.blendShapeWeights)
    const frame: PoseFrame = { revision: 1, world: rig.world, ...evaluate(weights) }
    return { rig, weights, evaluate, frame, jointsDirty: false, shapesDirty: false }
  })
  const groups = new Map<bigint, typeof rows>()
  for (const row of rows) {
    const id = row.rig.rendererId
    const group = groups.get(id)
    if (group) group.push(row)
    else groups.set(id, [row])
  }

  function getRotation(id: bigint): Point {
    return rotations.get(id) ?? zero
  }
  function rotate(id: bigint, angles: Point) {
    if (angles.length !== 3 || !angles.every(Number.isFinite))
      throw new RangeError('Invalid rotation')
    const affected = rows.filter((p) => p.rig.nodes.has(id))
    if (!affected.length) throw new RangeError('Unknown Transform ' + id)
    const previous = getRotation(id)
    if (angles.every((angle, i) => angle === previous[i])) return
    revision++
    if (angles.every((v) => v === 0)) rotations.delete(id)
    else rotations.set(id, [...angles])
    for (const row of affected) row.jointsDirty = true
  }
  function getWeight(part: number, channel: number) {
    const value = rows[part]?.weights[channel]
    if (value === undefined) throw new RangeError('Unknown part or channel')
    return value
  }
  function weight(part: number, channel: number, value: number) {
    const previous = getWeight(part, channel)
    if (!Number.isFinite(Math.fround(value))) throw new RangeError('Invalid blend shape weight')
    if (previous === Math.fround(value)) return
    revision++
    // glTF weights belong to the node, including every primitive it instantiates.
    for (const row of groups.get(rows[part]!.rig.rendererId)!) {
      row.weights[channel] = value
      row.shapesDirty = true
    }
  }
  function reset() {
    for (const id of rotations.keys()) rotate(id, zero)
    for (const [part, row] of rows.entries()) {
      for (let i = 0; i < row.weights.length; i++)
        weight(part, i, row.rig.blendShapeWeights[i] ?? 0)
    }
  }
  function frames(): readonly PoseFrame[] {
    const matrices = new Map<bigint, Float64Array>()
    const changed = [...rotations.keys()]
    function rotation(node: TransformNode) {
      const angles = rotations.get(node.id)
      return angles ? relative(node.rotation, angles) : node.rotation
    }
    return rows.map((row) => {
      if (!row.jointsDirty && !row.shapesDirty) return row.frame
      let world = row.frame.world
      if (row.jointsDirty) {
        const { nodes, bones } = row.rig
        world = changed.some((id) => nodes.has(id))
          ? jointPalette(nodes, bones, matrices, rotation)
          : row.rig.world
      }
      const offsets = row.shapesDirty ? row.evaluate(row.weights) : row.frame
      row.frame = { ...offsets, world, revision: row.frame.revision + 1 }
      row.jointsDirty = row.shapesDirty = false
      return row.frame
    })
  }
  return {
    frames,
    rotate,
    weight,
    getRotation,
    getWeight,
    reset,
    get revision() {
      return revision
    },
  }
}

export type ScenePose = ReturnType<typeof createPose>
