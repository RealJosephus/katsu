import { multiplyRotation, type Quaternion, type Vector } from '../assets/transforms'
import { unit } from './property'
import type { StudioMount } from './studioRig'
import type { StudioRouteGuide } from './studioRoute'
import { studioRouteLook } from './studioRouteLook'
import { studioRoutePath, studioRouteSegments } from './studioRoutePath'
import { studioRouteRotation, type StudioRouteScales } from './studioRouteScale'
import { studioRouteSpace, type StudioRouteBasis } from './studioRouteSpace'

type Path = ReturnType<typeof studioRoutePath>

/** Timeline only supplies position and rotation. An external solver may also
 * supply the compensated local scale of a guide. */
export type StudioRouteGuides = ReadonlyMap<
  string,
  Pick<StudioRouteBasis, 'position' | 'rotation'> & Partial<Pick<StudioRouteBasis, 'scale'>>
>

export interface StudioRouteGeometry {
  readonly parent: StudioRouteBasis
  /** World orientation of the first guide at launch or reset. */
  readonly rotation: Quaternion
  /** Read the current world position only when starting a segment. */
  readonly position: (mount: StudioMount) => Vector
}

export function studioRouteStart(guide: StudioRouteGuide) {
  return guide.source ? studioRouteRotation(guide.source.rotation) : guide.point.rotation
}

/** Use evaluated local guides when available. The auxiliary target belongs
 * to its own point, so both transform operations affect its world position. */
export function studioRouteGeometry(
  parent: StudioRouteBasis,
  points: readonly StudioRouteGuide[],
  solved?: StudioRouteGuides,
): StudioRouteGeometry {
  return bindRouteGuides(points)(parent, solved)
}

/** Reuse the point hierarchy across every tick of a compiled sequence. */
export function bindRouteGuides(points: readonly StudioRouteGuide[]) {
  const first = points[0]?.point
  if (!first) throw new Error('Missing Studio route start')
  const start = studioRouteStart(points[0]!)
  const byId = new Map(points.map(({ point }) => [point.id, point]))
  if (byId.size !== points.length) throw new Error('Duplicate Studio route point')
  return (
    root: StudioRouteBasis,
    solved?: StudioRouteGuides,
    scales?: StudioRouteScales,
  ): StudioRouteGeometry => {
    const parent = scales ? { ...root, scale: scales.root } : root
    const space = studioRouteSpace(parent)
    return {
      parent,
      rotation: unit(
        ...multiplyRotation(parent.rotation, (solved?.get(first.id) ?? first).rotation),
      ),
      position(mount) {
        const local = (solved?.get(mount.id) ?? mount).position
        if (byId.has(mount.id)) return space.world(local)
        const owner = mount.parent === null ? undefined : byId.get(mount.parent)
        if (!owner) throw new Error('Missing Studio route point for ' + mount.id)
        const evaluated = solved?.get(owner.id)
        const basis = {
          position: evaluated?.position ?? owner.position,
          rotation: evaluated?.rotation ?? (owner === first ? start : owner.rotation),
          scale:
            evaluated?.scale ?? (owner === first ? scales?.first : scales?.other) ?? owner.scale,
        }
        return space.world(studioRouteSpace(basis).world(local))
      },
    }
  }
}

export interface StudioRouteProgram extends StudioRouteGeometry {
  readonly points: readonly StudioRouteGuide[]
  readonly loop: boolean
  readonly orient: number
}

interface Pose {
  readonly status: 'playing' | 'paused' | 'stopped' | 'ended'
  readonly followsStart: boolean
  readonly segment: number
  readonly lap: number
  /** Time accumulated for the next update, including any final overshoot. */
  readonly elapsed: number
  readonly progress: number
  readonly position: Vector
  readonly localPosition: Vector
  readonly rotation: Quaternion
  readonly localRotation: Quaternion
  /** Local pose after movement but before the late look or reset. */
  readonly beforePosition: Vector
  readonly beforeLook: Quaternion
  readonly lookTarget: Vector | null
}

export interface StudioRouteFrame extends Pose {
  readonly duration: number
  advance(seconds: number, geometry?: StudioRouteGeometry): StudioRouteFrame
  play(seconds?: number, geometry?: StudioRouteGeometry): StudioRouteFrame
  pause(): StudioRouteFrame
  resume(): StudioRouteFrame
  stop(reset: boolean, geometry?: StudioRouteGeometry, phase?: 'update' | 'late'): StudioRouteFrame
}

function delta(value: number) {
  const seconds = Math.fround(value)
  if (value < 0 || !Number.isFinite(seconds)) throw new RangeError('Invalid Studio route step')
  return seconds
}

function place(parent: StudioRouteBasis, target: Vector) {
  const space = studioRouteSpace(parent)
  const localPosition = space.local(target)
  return { localPosition, position: space.world(localPosition) }
}

function relative({ rotation: [x, y, z, w] }: StudioRouteBasis, q: Quaternion) {
  return unit(...multiplyRotation([-x, -y, -z, w], q))
}

/** Native Update and LateUpdate for one route. Frames are immutable checkpoints.
 * A project pause holds the entire step, including the pending look direction.
 * Supplied geometry stays current until another snapshot replaces it. */
export function studioRoutePlayback(
  program: StudioRouteProgram,
  active: boolean,
  launchDelta = 0,
): StudioRouteFrame {
  const { points, loop, orient } = program
  const segments = studioRouteSegments(points, loop)
  if (!points.length) throw new Error('Missing Studio route start')
  if (![0, 1, 2].includes(orient)) throw new RangeError('Unknown Studio route orientation')
  const start = points[0]!.point

  function play(seconds = 0, geometry: StudioRouteGeometry = program): StudioRouteFrame {
    const dt = delta(seconds)
    if (!segments.length) return stopped(geometry)
    return enter(0, 0, undefined, geometry.rotation, dt, geometry)
  }

  function stopped(
    geometry: StudioRouteGeometry = program,
    previous?: Pick<Pose, 'localPosition' | 'localRotation'>,
  ): StudioRouteFrame {
    const { parent, rotation, position } = geometry
    const localRotation = relative(parent, rotation)
    const at = place(parent, position(start))
    return frame(
      {
        status: 'stopped',
        followsStart: true,
        segment: 0,
        lap: 0,
        elapsed: 0,
        progress: 0,
        ...at,
        rotation,
        localRotation,
        beforePosition: previous?.localPosition ?? at.localPosition,
        beforeLook: previous?.localRotation ?? localRotation,
        lookTarget: null,
      },
      null,
      geometry,
    )
  }

  function enter(
    index: number,
    lap: number,
    from: Vector | undefined,
    q: Quaternion,
    dt: number,
    geometry: StudioRouteGeometry,
  ): StudioRouteFrame {
    const segment = segments[index]!
    const path = studioRoutePath(
      segment.knots.map((m) => geometry.position(m)),
      segment.speed,
      segment.easeType,
      from,
    )
    return apply(
      path,
      { segment: index, lap, elapsed: 0, progress: 0, rotation: q },
      dt,
      geometry,
      false,
    )
  }

  function apply(
    path: Path,
    state: Pick<Pose, 'segment' | 'lap' | 'elapsed' | 'progress' | 'rotation'>,
    dt: number,
    geometry: StudioRouteGeometry,
    updated: boolean,
  ): StudioRouteFrame {
    const { parent } = geometry
    const at = place(parent, path.position(state.progress))
    const look = orient
      ? path.position(Math.min(1, Math.fround(state.progress + Math.fround(0.05))))
      : null
    const facing = look
      ? studioRouteLook(state.rotation, at.position, look, orient, dt)
      : state.rotation
    const beforeLook = relative(parent, state.rotation)
    return frame(
      {
        ...state,
        ...at,
        status: 'playing',
        followsStart: false,
        rotation: facing,
        localRotation: relative(parent, facing),
        beforePosition: at.localPosition,
        beforeLook,
        lookTarget: look,
      },
      path,
      geometry,
      updated,
    )
  }

  function frame(
    state: Pose,
    path: Path | null,
    source: StudioRouteGeometry,
    updated = false,
  ): StudioRouteFrame {
    const { status, segment, lap, elapsed, localRotation, localPosition } = state
    function hold(
      geometry: StudioRouteGeometry,
      position: Vector,
      rotation: Quaternion,
      stop: boolean,
    ) {
      const { parent } = geometry
      return frame(
        {
          ...state,
          status: stop ? 'stopped' : status,
          followsStart: false,
          localPosition: position,
          localRotation: rotation,
          beforePosition: position,
          beforeLook: rotation,
          position: studioRouteSpace(parent).world(position),
          rotation: unit(...multiplyRotation(parent.rotation, rotation)),
          lookTarget: null,
        },
        stop ? null : path,
        geometry,
      )
    }
    const result: StudioRouteFrame = {
      ...state,
      duration: path?.duration ?? 0,
      play: (seconds, geometry = source) => play(seconds, geometry),
      stop(reset, geometry = source, phase = 'late') {
        const before = phase === 'update'
        const position = before ? state.beforePosition : localPosition
        const rotation = before ? state.beforeLook : localRotation
        return reset
          ? stopped(geometry, { localPosition: position, localRotation: rotation })
          : hold(geometry, position, rotation, true)
      },
      pause: () =>
        status === 'playing'
          ? frame({ ...state, status: 'paused' }, path, source, updated)
          : result,
      resume: () =>
        status === 'paused'
          ? frame({ ...state, status: 'playing' }, path, source, updated)
          : result,
      advance(seconds, current) {
        const dt = delta(seconds)
        const geometry = current ?? source
        // Stop(true) subscribes to the first guide on every late update.
        // Stop(false) and natural completion instead retain the local pose.
        if (state.followsStart) return stopped(geometry, state)
        if (status === 'paused') return result
        if (status !== 'playing' || !path)
          return current ? hold(current, localPosition, localRotation, false) : result
        const rotation = unit(...multiplyRotation(geometry.parent.rotation, localRotation))
        // Studio writes the previous percentage, advances the clock, then
        // checks for completion on the following update. Excess time is lost.
        const fraction = path.duration ? Math.fround(elapsed / path.duration) : Number(updated)
        if (fraction < 1) {
          const next = Math.fround(elapsed + dt)
          if (!Number.isFinite(next)) throw new RangeError('Studio route time overflow')
          return apply(
            path,
            { segment, lap, elapsed: next, progress: fraction, rotation },
            dt,
            geometry,
            true,
          )
        }
        const end = place(geometry.parent, path.position(1))
        if (segment + 1 < segments.length)
          return enter(segment + 1, lap, end.position, rotation, dt, geometry)
        if (loop) return enter(0, lap + 1, end.position, rotation, dt, geometry)
        return frame(
          {
            ...state,
            ...end,
            rotation,
            beforePosition: end.localPosition,
            beforeLook: localRotation,
            status: 'ended',
            progress: 1,
            lookTarget: null,
          },
          path,
          geometry,
        )
      },
    }
    return result
  }
  // Loading an idle route registers the first copy for LateUpdate. The child
  // root still has its prefab pose if a consumer reads it earlier that frame.
  return active
    ? play(launchDelta)
    : stopped(program, { localPosition: [0, 0, 0], localRotation: [0, 0, 0, 1] })
}
