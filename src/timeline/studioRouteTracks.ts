import { createMotion } from './motion'
import type { Mix, PlaybackFrame } from './playback'
import type { studioMotion } from './studio'
import { mountStudioMotion, type StudioMount } from './studioRig'
import type { StudioRouteGuide } from './studioRoute'
import type { StudioRouteStep } from './studioRouteMotion'
import type { StudioSceneStep } from './studioScenePlayback'

export type StudioRouteEvent = Pick<StudioRouteStep, 'command' | 'afterUpdate' | 'parent'>

/** Compile just the native guide writers. The full rig still owns constraints
 * and the passive changeAmount fields. Incoming links require solved steps. */
export function* studioRouteTracks(
  root: StudioMount,
  { point, aid }: StudioRouteGuide,
  bound: ReturnType<typeof studioMotion>,
  steps: readonly StudioSceneStep[],
  mix: Mix,
  event?: (step: StudioSceneStep, index: number) => StudioRouteEvent | undefined,
): Generator<StudioRouteStep> {
  const key = root.address!.objectKey
  for (const { child } of bound.endpoints) {
    if (child.status === 'bound' && child.target.objectKey === key)
      throw new Error('Supply solved steps for a constrained Studio route')
  }
  const tracks = bound.tracks.filter(({ id }) => {
    const target = bound.targets.get(id)!
    return target.objectKey === key && (target.kind === 'root' || target.kind === 'routeStart')
  })
  const mounts = [root, point, aid]
  const program = mountStudioMotion(
    { ...bound, tracks, issues: [], endpoints: [] },
    bound.sceneId,
    mounts,
  )
  if (program.unbound.length) throw new Error('Unbound Studio route guide')
  const motion = createMotion({ tracks: program.tracks }, mix)
  function sample(at: PlaybackFrame) {
    if (at.timelineTime === null || !tracks.length) return
    const frame = motion.sample(at)
    const guides = new Map<string, Pick<StudioMount, 'position' | 'rotation'>>()
    for (const mount of mounts) {
      const node = program.channels.get(mount.id)!
      const position = frame.value(node.position)
      const rotation = frame.value(node.rotation)
      if (position === undefined && rotation === undefined) continue
      if (position !== undefined && (typeof position !== 'object' || position.length !== 3))
        throw new Error('Invalid Studio route guide position')
      if (rotation !== undefined && (typeof rotation !== 'object' || rotation.length !== 4))
        throw new Error('Invalid Studio route guide rotation')
      guides.set(mount.id, {
        position: position ?? mount.position,
        rotation: rotation ?? mount.rotation,
      })
    }
    return guides
  }

  for (const [index, step] of steps.entries()) {
    const { time, seconds, at, seek, late } = step
    const final = late ?? seek
    const guides = sample(at)
    const lateGuides = final && sample(final)
    yield {
      time,
      seconds,
      ...event?.(step, index),
      ...(guides && { guides }),
      ...(lateGuides && { lateGuides }),
    }
  }
}
