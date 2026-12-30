import { createMotion, type MotionFrame, type MotionPass } from './motion'
import type { Mix, PlaybackFrame } from './playback'
import { studioConstraintPass, studioGuideLinks, type StudioExpressions } from './studioConstraints'
import type { mountStudioMotion, StudioMount } from './studioRig'
import { compareTime } from './time'
import type { TransformBinding, WorldLink } from './world'

type Mounted = ReturnType<typeof mountStudioMotion>
type Pose = Pick<StudioMount, 'position' | 'rotation' | 'scale'>

export interface StudioConstraintState extends Mounted {
  readonly originals: ReadonlyMap<string, Pose>
  /** Immediate Transform writes, before the next guide update. */
  readonly restored: { readonly target: string; readonly local: Partial<Pose> } | null
}

export function studioLocalPose(node: TransformBinding, frame: MotionFrame): Pose {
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
  phase?: MotionPass['phase'],
): StudioConstraintState {
  const originals = new Map<string, Pose>()
  if (program.constraintLinks.length) {
    const world = { ...program.world, links: [] }
    const frame = createMotion(program, mix, world).sample(at, phase && { phase })
    for (const link of program.constraintLinks)
      originals.set(link.id, studioLocalPose(program.channels.get(link.target)!, frame))
  }
  return { ...program, originals, restored: null }
}

export interface StudioSwitchChange {
  readonly id: string
  readonly target: string
  readonly enabled: boolean
  readonly restored: Partial<Pose> | null
}

type Action = 'enable' | 'disable' | 'remove'

// A handoff can disable one constraint and enable another on the same target.
// The second command must see the first restoration before the next world solve.
function commit(
  state: StudioConstraintState,
  before: MotionFrame,
  actions: ReadonlyMap<string, Action>,
) {
  if (!before.usesProgram(state)) throw new Error('Stale Studio constraint frame')
  const changes: StudioSwitchChange[] = []
  if (!actions.size) return { state, changes }
  const links = new Map(state.constraintLinks.map((link) => [link.id, link]))
  const originals = new Map(state.originals)
  const pending = new Map<string, Pose>()
  let base = state.base
  let constraintTargets = state.constraintTargets
  const removedGates = new Map<string, string>()
  for (const [id, action] of actions) {
    const link = links.get(id)
    const original = originals.get(id)
    if (!link || !original) throw new Error('Unknown Studio constraint ' + id)
    const remove = action === 'remove'
    const enabled = action === 'enable'
    if (!remove && !enabled && action !== 'disable') throw new Error('Invalid constraint action')
    if (!remove && enabled === link.enabled) continue

    const target = link.target
    const node = state.channels.get(target)!
    const current = pending.get(target) ?? studioLocalPose(node, before)
    if (enabled) {
      originals.set(id, Object.freeze({ ...current, scale: original.scale }))
      changes.push({ id, target, enabled, restored: null })
      continue
    }
    if (remove) {
      originals.delete(id)
      if (link.gate) removedGates.set(link.gate, id)
    }
    const local = Object.freeze({
      ...(link.positionOffset && { position: original.position }),
      ...(link.rotationOffset && { rotation: original.rotation }),
      ...(remove && link.scaleOffset && { scale: original.scale }),
    })
    pending.set(target, { ...current, ...local })
    changes.push({ id, target, enabled, restored: local })
    if (base === state.base) {
      base = new Map(base)
      constraintTargets = new Map(constraintTargets)
    }
    // Disable retains only this constraint's last scale write. A prior guide
    // request and its compensated local value are different quantities.
    const scale = local.scale ?? heldScale(node, before, id)
    writePose(state, base, constraintTargets, target, scale ? { ...local, scale } : local)
  }
  if (!changes.length) return { state, changes }
  function update(records: readonly WorldLink[]) {
    const result: WorldLink[] = []
    for (const item of records) {
      const action = actions.get(item.id)
      if (action !== 'remove')
        result.push(action ? { ...item, enabled: action === 'enable' } : item)
    }
    return result
  }
  const orphaned = state.tracks.filter((track) => removedGates.has(track.target))
  const last = changes.at(-1)!
  const next: StudioConstraintState = {
    ...state,
    base,
    originals,
    restored: last.restored && { target: last.target, local: last.restored },
    constraintTargets,
    constraintLinks: update(state.constraintLinks),
    world: { ...state.world, links: update(state.world.links) },
    suppressed: state.suppressed.filter((row) => actions.get(row.id) !== 'remove'),
    tracks: orphaned.length
      ? state.tracks.filter((track) => !removedGates.has(track.target))
      : state.tracks,
    unbound: [
      ...state.unbound,
      ...orphaned.map((track) => ({
        id: track.id,
        reason: 'Removed constraint ' + removedGates.get(track.target),
      })),
    ],
  }
  return { state: next, changes }
}

/** An explicit Studio edit creates a new motion program. Seeking or sampling never
 * updates the saved pose. An animated switch still takes priority during playback. */
export function editStudioConstraint(
  state: StudioConstraintState,
  id: string,
  action: Action,
  before: MotionFrame,
): StudioConstraintState {
  return commit(state, before, new Map([[id, action]])).state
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
      const local = studioLocalPose(node, before)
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

export interface StudioSwitchStep {
  readonly state: StudioConstraintState
  /** Before the first interpolation only the saved enabled flags are in effect. */
  readonly switches: MotionFrame | null
  readonly changes: readonly StudioSwitchChange[]
  readonly frame: MotionFrame
  advance(at: PlaybackFrame): StudioSwitchStep
  /** One source frame, optionally with a direct Timeline seek after Update. */
  advanceNative(at: PlaybackFrame, seek?: PlaybackFrame, late?: PlaybackFrame): StudioNativeStep
}

export interface StudioNativeStep extends StudioSwitchStep {
  /** After Timeline interpolation and guide constraints, before route movement. */
  readonly guides: MotionFrame
  /** After movement, before any direct seek or late orientation. */
  readonly update: MotionFrame
  /** After the optional seek. The inherited frame is the final visible pose. */
  readonly command: MotionFrame
}

/** Replay an explicit sequence of native interpolation calls. Each returned
 * step can be retained as a checkpoint or used to start a different sequence.
 * The ordinary createMotion sampler remains independent of visit order. */
export function studioSwitchPlayback(
  initial: StudioConstraintState,
  start: PlaybackFrame,
  mix: Mix = {},
  initialPass?: MotionPass,
): StudioSwitchStep {
  const gates = new Set(initial.constraintLinks.map((link) => link.gate))
  const tracks = initial.tracks
    .filter((t) => gates.has(t.target))
    .sort((a, b) => a.priority - b.priority)
  const controls = createMotion({ tracks }, mix)
  // Sample each switch once, separately from the solved pose. Otherwise
  // the switch would override the very enabled flag just set by its command.
  const poseMix = { ...mix, muted: [...(mix.muted ?? []), ...tracks.map((t) => t.id)] }
  const interpolated = new Set(initial.tracks.filter((t) => t.timelineSample).map((t) => t.id))
  function compile(state: StudioConstraintState) {
    const motion = createMotion(state, poseMix)
    let early: ReturnType<typeof createMotion> | undefined
    function guideMotion() {
      if (state.constraintPass === 'guides') return motion
      early ??= createMotion(state, poseMix, {
        ...state.world,
        links: studioGuideLinks(state.constraintLinks, state.constraintGuides).links,
      })
      return early
    }
    const links = new Map<string, WorldLink>()
    for (const link of state.constraintLinks) if (link.gate) links.set(link.gate, link)
    function interpolate(before: MotionFrame, at: PlaybackFrame) {
      const flags = controls.sample(at)
      const actions = new Map<string, Action>()
      for (const track of tracks) {
        const writer = flags.writer(track.target)
        if (writer?.id !== track.id) continue
        if (typeof writer.value !== 'boolean') throw new Error('Invalid Studio constraint switch')
        const link = links.get(track.target)!
        if (link.enabled !== writer.value) actions.set(link.id, writer.value ? 'enable' : 'disable')
      }
      return { ...commit(state, before, actions), flags }
    }
    function step(
      frame: MotionFrame,
      switches: MotionFrame | null,
      changes: readonly StudioSwitchChange[],
    ): StudioSwitchStep {
      return {
        state,
        frame,
        switches,
        changes,
        advance(next) {
          const edit = interpolate(frame, next)
          const program = edit.state === state ? current : compile(edit.state)
          return program.step(program.motion.sample(next), edit.flags, edit.changes)
        },
        advanceNative(at, seek, late) {
          if (
            (seek && compareTime(at.time, seek.time) !== 0) ||
            (late && compareTime(at.time, late.time) !== 0)
          )
            throw new RangeError('Studio callbacks must share the source frame')
          const first = interpolate(frame, at)
          const active = first.state === state ? current : compile(first.state)
          const early = active.guideMotion()
          const guides = early.sample(at, { phase: 'guides' })
          const hold: NonNullable<MotionPass['held']> = (id, target) =>
            guides.contributions(target).find((write) => write.id === id)?.value
          const update = early.sample(at, { phase: 'update', held: hold })
          // A direct seek interpolates immediately without another Update postfix.
          // Only channels written by that interpolation displace earlier guide writes.
          const last = seek ? active.interpolate(update, seek) : first
          const program = last.state === first.state ? active : compile(last.state)
          const held: typeof hold = seek
            ? (id, target, prior) =>
                prior && interpolated.has(prior.id) ? undefined : hold(id, target, prior)
            : hold
          const command = seek
            ? program.guideMotion().sample(seek, { phase: 'update', held })
            : update
          const visible = program.motion.sample(
            late ?? seek ?? at,
            last.state.constraintPass === 'guides' ? { phase: 'late', held } : { phase: 'late' },
          )
          const changes = seek ? [...first.changes, ...last.changes] : first.changes
          return { ...program.step(visible, last.flags, changes), guides, update, command }
        },
      }
    }
    const current = { step, motion, guideMotion, interpolate }
    return current
  }
  const program = compile(initial)
  return program.step(program.motion.sample(start, initialPass), null, [])
}
