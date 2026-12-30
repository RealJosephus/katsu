import type { StudioRouteControls } from '../formats/studio/routes'
import { createMotion } from './motion'
import type { Mix, PlaybackFrame } from './playback'
import type { studioMotion } from './studio'
import { mountStudioMotion, type HierarchyObject, type StudioMount } from './studioRig'
import type { StudioRouteGuide } from './studioRoute'
import { studioRouteParents } from './studioRouteChain'
import { studioRouteMotion, type StudioRouteStep } from './studioRouteMotion'
import type { StudioSceneStep } from './studioScenePlayback'

export type StudioRouteEvent = Pick<StudioRouteStep, 'command' | 'afterUpdate' | 'parent'>
export type StudioRouteEvents = (
  key: number,
  step: StudioSceneStep,
  index: number,
) => Pick<StudioRouteEvent, 'command' | 'afterUpdate'> | undefined

/** Assembly callback for studioHierarchy. The hierarchy visits the complete
 * parent branch first, so children can sample it without advancing any clocks. */
export function studioRouteBranches(
  controls: ReadonlyMap<number, StudioRouteControls>,
  bound: ReturnType<typeof studioMotion>,
  steps: readonly StudioSceneStep[],
  mix: Mix,
  event?: StudioRouteEvents,
) {
  const parents = new Map<string, StudioMount>()
  return (root: StudioMount, object: HierarchyObject) => {
    if (object.kind === 3) parents.set(root.id, root)
    if (object.kind !== 4) return
    const record = controls.get(object.key)
    if (!record) throw new Error('Missing Studio route controls at ' + root.id)
    const ancestors: StudioMount[] = []
    let id = root.parent
    while (id !== null) {
      const mount = parents.get(id)
      if (!mount) throw new Error('Missing solved Studio route ancestor at ' + id)
      ancestors.push(mount)
      id = mount.parent
    }
    ancestors.reverse()
    const branch = studioRouteMotion(root, record, (start) =>
      studioRouteTracks(
        root,
        start,
        bound,
        steps,
        mix,
        (step, index) => event?.(object.key, step, index),
        ancestors,
      ),
    )
    parents.set(root.id, root)
    parents.set(branch.childRoot.id, branch.childRoot)
    return branch
  }
}

/** Compile just the native guide writers. The full rig still owns constraints
 * and the passive changeAmount fields. Incoming links require solved steps. */
export function* studioRouteTracks(
  root: StudioMount,
  start: StudioRouteGuide,
  bound: ReturnType<typeof studioMotion>,
  steps: readonly StudioSceneStep[],
  mix: Mix,
  event?: (step: StudioSceneStep, index: number) => StudioRouteEvent | undefined,
  ancestors: readonly StudioMount[] = [],
): Generator<StudioRouteStep> {
  const key = root.address!.objectKey
  const chain = [...ancestors, root]
  const parents = ancestors.length ? studioRouteParents(chain, start) : undefined
  const roots = chain.filter((mount) => mount.address)
  const keys = new Set(roots.map((mount) => mount.address!.objectKey))
  for (const { child } of bound.endpoints) {
    if (child.status === 'bound' && keys.has(child.target.objectKey))
      throw new Error('Supply solved steps for a constrained Studio route')
  }
  const tracks = bound.tracks.filter(({ id }) => {
    const target = bound.targets.get(id)!
    return target.kind === 'root'
      ? keys.has(target.objectKey)
      : target.objectKey === key && target.kind === 'routeStart'
  })
  const mounts = [...roots, start.point, start.aid]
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
      ...parents?.(time, guides, lateGuides),
      ...(guides && { guides }),
      ...(lateGuides && { lateGuides }),
    }
  }
}
