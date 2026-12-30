import { createMotion, type MotionFrame } from './motion'
import type { Mix, PlaybackFrame } from './playback'
import { studioConstraintPass, studioGuideLinks, type StudioExpressions } from './studioConstraints'
import type { mountStudioMotion, StudioMount } from './studioRig'
import type { TransformBinding, WorldLink } from './world'

type Mounted = ReturnType<typeof mountStudioMotion>
type Pose = Pick<StudioMount, 'position' | 'rotation' | 'scale'>

export interface StudioConstraintState extends Mounted {
  readonly originals: ReadonlyMap<string, Pose>
  /** Immediate Transform writes, before the next guide update. */
  readonly restored: { readonly target: string; readonly local: Partial<Pose> } | null
}

function localPose(node: TransformBinding, frame: MotionFrame): Pose {
  const position = frame.value(node.position)
  const rotation = frame.value(node.rotation)
  const scale = frame.value(node.scale)
  if (
    typeof position !== 'object' ||
    position.length !== 3 ||
    typeof rotation !== 'object' ||
    rotation.length !== 4 ||
    typeof scale !== 'object' ||
    scale.length !== 3
  )
    throw new Error('Missing Studio transform ' + node.id)
  return Object.freeze({ position, rotation, scale })
}

function heldScale(node: TransformBinding, frame: MotionFrame, id: string) {
  const request = node.scaleGuide && frame.writer(node.scaleGuide.source)
  const writer = request?.id === id ? request : frame.writer(node.scale)
  if (writer?.id !== id) return
  const value = writer.value
  if (typeof value !== 'object' || value.length !== 3) throw new Error('Invalid Studio scale')
  return value
}

// Keep inactive guide fields separate from the effective Transform. A fixed
// root, for example, requests unit world scale regardless of its saved scale.
function writePose(
  state: StudioConstraintState,
  base: Mounted['base'],
  targets: Mounted['constraintTargets'],
  target: string,
  { position, rotation, scale }: Partial<Pose>,
) {
  const node = state.channels.get(target)!
  const mount = targets.get(target)!
  if (position) base.set(node.position, position)
  if (rotation) base.set(node.rotation, rotation)
  if (scale && (mount.address?.kind !== 'root' || !mount.guideOnly?.scale))
    base.set(node.scaleGuide?.source ?? node.scale, scale)
  const saved = mount.guideOnly
  if (!saved) return
  const changes = {
    ...(saved.position && position && { position }),
    ...(saved.rotation && rotation && { rotation }),
    ...(saved.scale && scale && { scale }),
  }
  targets.set(target, { ...mount, guideOnly: { ...saved, ...changes } })
  for (const control of state.guideOnly) {
    const value = changes[control.axis]
    if (control.mount === target && value) base.set(control.target, value)
  }
}

/** Capture the target locals at creation, before the first constraint pass. */
export function beginStudioConstraints(
  program: Mounted,
  at: PlaybackFrame,
  mix: Mix = {},
): StudioConstraintState {
  const originals = new Map<string, Pose>()
  if (program.constraintLinks.length) {
    const world = { ...program.world, links: [] }
    const frame = createMotion({ ...program, world }, mix).sample(at)
    for (const link of program.constraintLinks)
      originals.set(link.id, localPose(program.channels.get(link.target)!, frame))
  }
  return { ...program, originals, restored: null }
}

/** An explicit Studio edit creates a new motion program. Seeking or sampling never
 * updates the saved pose. An animated switch still takes priority during playback. */
export function editStudioConstraint(
  state: StudioConstraintState,
  id: string,
  action: 'enable' | 'disable' | 'remove',
  before: MotionFrame,
): StudioConstraintState {
  const link = state.constraintLinks.find((item) => item.id === id)
  const original = state.originals.get(id)
  if (!link || !original) throw new Error('Unknown Studio constraint ' + id)
  if (!before.usesProgram(state)) throw new Error('Stale Studio constraint frame')
  const remove = action === 'remove'
  const enabled = action === 'enable'
  if (!remove && !enabled && action !== 'disable') throw new Error('Invalid constraint action')
  if (!remove && enabled === link.enabled) return state

  const target = link.target
  const node = state.channels.get(target)!
  const originals = new Map(state.originals)
  const base = enabled ? state.base : new Map(state.base)
  let restored: StudioConstraintState['restored'] = null
  const constraintTargets = enabled ? state.constraintTargets : new Map(state.constraintTargets)
  if (enabled) {
    const { position, rotation } = localPose(node, before)
    originals.set(id, Object.freeze({ position, rotation, scale: original.scale }))
  } else {
    if (remove) originals.delete(id)
    const local = Object.freeze({
      ...(link.positionOffset && { position: original.position }),
      ...(link.rotationOffset && { rotation: original.rotation }),
      ...(remove && link.scaleOffset && { scale: original.scale }),
    })
    restored = { target, local }
    // Disable leaves the last scale in place. Retain the requested guide value
    // when it was written before compensation, never bake another driver's output.
    const scale = local.scale ?? heldScale(node, before, id)
    writePose(state, base, constraintTargets, target, scale ? { ...local, scale } : local)
  }

  function update(links: readonly WorldLink[]) {
    return remove
      ? links.filter((item) => item.id !== id)
      : links.map((item) => (item.id === id ? { ...item, enabled } : item))
  }
  const gate = remove ? link.gate : undefined
  const orphaned = gate ? state.tracks.filter((track) => track.target === gate) : []
  return {
    ...state,
    base,
    originals,
    restored,
    constraintTargets,
    constraintLinks: update(state.constraintLinks),
    world: { ...state.world, links: update(state.world.links) },
    suppressed: remove ? state.suppressed.filter((row) => row.id !== id) : state.suppressed,
    tracks: gate ? state.tracks.filter((track) => track.target !== gate) : state.tracks,
    unbound: [
      ...state.unbound,
      ...orphaned.map((track) => ({ id: track.id, reason: 'Removed constraint ' + id })),
    ],
  }
}

/** Change the active pass without remounting or resetting the creation poses.
 * The previous frame supplies only the axes that lose their final writer. */
export function updateStudioExpressions(
  state: StudioConstraintState,
  activity: StudioExpressions,
  before: MotionFrame,
): StudioConstraintState {
  if (!before.usesProgram(state)) throw new Error('Stale Studio constraint frame')
  const pass = studioConstraintPass(activity)
  if (pass === state.constraintPass) return state
  const selected =
    pass === 'guides'
      ? studioGuideLinks(state.constraintLinks, state.constraintGuides)
      : { links: state.constraintLinks, suppressed: [] }
  let base = state.base
  let constraintTargets = state.constraintTargets
  if (selected.suppressed.length) {
    const targets = new Map(state.constraintLinks.map((link) => [link.id, link.target]))
    for (const { id, axis } of selected.suppressed) {
      const target = targets.get(id)!
      const node = state.channels.get(target)!
      if (before.writer(node[axis])?.id !== id) continue
      if (base === state.base) {
        base = new Map(base)
        constraintTargets = new Map(constraintTargets)
      }
      const local = localPose(node, before)
      writePose(state, base, constraintTargets, target, { [axis]: local[axis] })
    }
  }
  return {
    ...state,
    base,
    constraintTargets,
    constraintPass: pass,
    suppressed: selected.suppressed,
    world: { ...state.world, links: selected.links },
    restored: null,
  }
}
