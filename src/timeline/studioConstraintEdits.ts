import { createMotion, type MotionFrame } from './motion'
import type { Mix, PlaybackFrame } from './playback'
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
  const mount = state.constraintTargets.get(target)!
  const originals = new Map(state.originals)
  const base = enabled ? state.base : new Map(state.base)
  let restored: StudioConstraintState['restored'] = null
  let constraintTargets = state.constraintTargets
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
    if (local.position) base.set(node.position, local.position)
    if (local.rotation) base.set(node.rotation, local.rotation)

    // Disable leaves the last scale in place. Retain the requested guide value
    // when it was written before compensation, never bake another driver's output.
    const scale = local.scale ?? heldScale(node, before, id)
    if (scale && (mount.address?.kind !== 'root' || !mount.guideOnly?.scale))
      base.set(node.scaleGuide?.source ?? node.scale, scale)

    // Some saved guide axes are detached from the effective Transform.
    if (mount.guideOnly) {
      const saved = mount.guideOnly
      const changes = {
        ...(saved.position && local.position && { position: local.position }),
        ...(saved.rotation && local.rotation && { rotation: local.rotation }),
        ...(saved.scale && scale && { scale }),
      }
      constraintTargets = new Map(state.constraintTargets)
      constraintTargets.set(target, { ...mount, guideOnly: { ...saved, ...changes } })
      for (const control of state.guideOnly) {
        const value = changes[control.axis]
        if (control.mount === target && value) base.set(control.target, value)
      }
    }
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
