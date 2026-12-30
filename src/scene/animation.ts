import type { MotionFrame } from '../timeline/motion'
import type { PlaybackFrame } from '../timeline/playback'
import type { GeometryScene } from './geometry'
import type { Instance } from './instances'
import type { JointPose, ScenePose } from './pose'

/** One destination has one final writer, after mixing and constraints. */
export type PoseRoute = { readonly target: string } & (
  | { readonly kind: keyof JointPose; readonly node: bigint }
  | { readonly kind: 'weight'; readonly part: number; readonly channel: number }
  | { readonly kind: 'placement' }
)

export interface SceneAnimation {
  readonly current: () => PlaybackFrame
  readonly motion: { sample(frame: PlaybackFrame): MotionFrame }
  readonly bindings: readonly {
    readonly instance: Instance
    readonly routes: readonly PoseRoute[]
  }[]
}

/** Resolve part ordinals and joint IDs once against this generation of an instance. */
export function bindAnimation(scene: GeometryScene, pose: ScenePose, routes: readonly PoseRoute[]) {
  const used = new Set<string>()
  const bound = routes.map((route) => {
    if (!route.target) throw new Error('Empty motion target')
    function reserve(key: string) {
      if (used.has(key)) throw new Error('Duplicate animation destination ' + key)
      used.add(key)
    }
    const { target, kind } = route
    if (kind === 'placement') {
      reserve(kind)
      return { kind, target } as const
    }
    if (kind === 'weight') {
      const { part, channel } = route
      pose.getWeight(part, channel)
      const renderer = scene.parts[part]!.rig.rendererId
      reserve(kind + '/' + renderer + '/' + channel)
      return { kind, target, renderer, channel } as const
    }
    const { node } = route
    if (!scene.parts.some((part) => part.rig.nodes.has(node)))
      throw new RangeError('Unknown animated Transform ' + node)
    reserve((kind === 'rotationOffset' ? 'rotation' : kind) + '/' + node)
    return { kind, target, node } as const
  })
  function evaluate(frame: MotionFrame, base?: Float32Array) {
    const joints = new Map<bigint, JointPose>()
    const weights = new Map<bigint, Map<number, number>>()
    let placement = base
    for (const route of bound) {
      const { target, kind } = route
      const value = frame.value(target)
      if (value === undefined) continue
      const invalid = () => new TypeError('Invalid ' + kind + ' value at ' + target)
      if (kind === 'weight') {
        if (typeof value !== 'number' || !Number.isFinite(Math.fround(value))) throw invalid()
        const map = weights.get(route.renderer) ?? new Map<number, number>()
        map.set(route.channel, value)
        weights.set(route.renderer, map)
        continue
      }
      if (typeof value !== 'object') throw invalid()
      if (kind === 'placement') {
        if (value.length !== 3 || !value.every((v) => Number.isFinite(Math.fround(v))))
          throw invalid()
        // Replace the scene-space origin only. Preserve the authored linear transform.
        placement = base?.slice() ?? Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
        placement.set(value, 12)
        continue
      }
      const joint = joints.get(route.node) ?? {}
      if (kind === 'rotation' || kind === 'rotationOffset') {
        if (value.length !== 4) throw invalid()
        joint[kind] = value
      } else {
        if (value.length !== 3) throw invalid()
        joint[kind] = value
      }
      joints.set(route.node, joint)
    }
    return { placement, locals: pose.layered({ joints, weights }) }
  }
  let last:
    | {
        frame: MotionFrame
        base: Float32Array | undefined
        revision: number
        result: ReturnType<typeof evaluate>
      }
    | undefined
  return (frame: MotionFrame, base?: Float32Array) => {
    if (!last || last.frame !== frame || last.base !== base || last.revision !== pose.revision)
      last = { frame, base, revision: pose.revision, result: evaluate(frame, base) }
    return last.result
  }
}
