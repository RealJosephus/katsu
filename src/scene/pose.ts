import {
  jointPalette,
  multiplyRotation,
  type TransformNode,
  type Quaternion,
} from '../assets/transforms'
import { shapeEvaluator } from './shapes'
import type { GeometryScene } from './geometry'
import type { Point } from './camera'

const zero: Point = [0, 0, 0]

/** Intrinsic X, Y, Z offsets after the stored local rotation. */
function relative(source: TransformNode['rotation'], angles: Point) {
  let result = source
  for (const [axis, angle] of angles.entries()) {
    if (!angle) continue
    const half = (angle * Math.PI) / 360
    const value = Math.sin(half)
    result = multiplyRotation(result, [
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

export interface JointPose {
  position?: Point
  scale?: Point
  rotation?: Quaternion
  rotationOffset?: Quaternion
}

export interface PoseLayer {
  readonly joints: ReadonlyMap<bigint, JointPose>
  readonly weights: ReadonlyMap<bigint, ReadonlyMap<number, number>>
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
  function local(node: TransformNode, layer?: PoseLayer) {
    const override = layer?.joints.get(node.id)
    const angles = rotations.get(node.id)
    if (!override && !angles) return node
    let rotation = override?.rotation ?? (angles ? relative(node.rotation, angles) : node.rotation)
    if (override?.rotationOffset) rotation = multiplyRotation(rotation, override.rotationOffset)
    return {
      ...node,
      rotation,
      position: override?.position ?? node.position,
      scale: override?.scale ?? node.scale,
    }
  }
  function frames(): readonly PoseFrame[] {
    const matrices = new Map<bigint, Float64Array>()
    const changed = [...rotations.keys()]
    return rows.map((row) => {
      if (!row.jointsDirty && !row.shapesDirty) return row.frame
      let world = row.frame.world
      if (row.jointsDirty) {
        const { nodes, bones } = row.rig
        world = changed.some((id) => nodes.has(id))
          ? jointPalette(nodes, bones, matrices, local)
          : row.rig.world
      }
      const offsets = row.shapesDirty ? row.evaluate(row.weights) : row.frame
      row.frame = { ...offsets, world, revision: row.frame.revision + 1 }
      row.jointsDirty = row.shapesDirty = false
      return row.frame
    })
  }
  // Sample onto the authored pose. The next frame can drop any subset of animated channels.
  function layered(layer: PoseLayer): readonly Omit<PoseFrame, 'revision'>[] {
    const base = frames()
    const matrices = new Map<bigint, Float64Array>()
    const changed = [...layer.joints.keys()]
    return rows.map(({ rig, weights, evaluate }, index) => {
      const joints = changed.some((id) => rig.nodes.has(id))
      const values = layer.weights.get(rig.rendererId)
      const frame = base[index]!
      if (!joints && !values) return frame
      const world = joints
        ? jointPalette(rig.nodes, rig.bones, matrices, (node) => local(node, layer))
        : frame.world
      if (!values) return { ...frame, world }
      const sample = weights.slice()
      for (const [channel, value] of values) sample[channel] = value
      return { world, ...evaluate(sample) }
    })
  }
  return {
    frames,
    layered,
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
