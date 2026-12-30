import { multiplyRotation, type Quaternion, type Vector } from '../assets/transforms'
import type { StudioObject } from '../formats/studio'
import type { MotionPhase, MotionTrack } from './motion'
import type { Constraint } from './constraints'
import type { Property } from './property'
import type { studioMotion } from './studio'
import type { StudioAnimatorBinding } from './studioAnimator'
import { studioConstraints, studioGuideLinks } from './studioConstraints'
import { studioRouteRotation } from './studioRouteScale'
import type { StudioTarget } from './targets'
import type { Rational } from './time'
import type { TransformBinding } from './world'

type Channel = 'position' | 'rotation' | 'scale'

export interface StudioMount {
  readonly id: string
  readonly parent: string | null
  readonly position: Vector
  readonly rotation: Quaternion
  readonly scale: Vector
  /** Requested world scale for a nested GuideObject with calcScale enabled. */
  readonly worldScale?: Vector
  /** Unaddressed ancestors still participate in world-space evaluation. */
  readonly address?: Pick<StudioTarget, 'objectKey' | 'kind' | 'path' | 'slot' | 'generation'>
  /** Only axes known to drive this local transform. Detached guides use their own mount. */
  readonly localGuide?: readonly Channel[]
  /** Stored guide fields that do not drive a Transform axis. */
  readonly guideOnly?: Partial<Pick<StudioMount, Channel>>
  readonly activeFK?: boolean
  /** A stopped route copies the start guide, whose only live axis is rotation. */
  readonly followStart?: string
  /** A route moves its dedicated child root independently of item animation clocks. */
  readonly route?: (
    time: Rational,
    phase?: MotionPhase,
  ) => Pick<StudioMount, 'position' | 'rotation'>
  readonly animation?: {
    readonly rate: Rational
    readonly axes: Partial<Record<Channel, MotionTrack['sample']>>
    readonly native?: Partial<Record<Channel, StudioAnimatorBinding>>
  }
}

/** Native changeAmount Euler angles apply Z, then X, then Y in degrees. */
export function studioRotation([x, y, z]: Vector): Quaternion {
  const half = Math.PI / 360
  const qx: Quaternion = [Math.sin(x * half), 0, 0, Math.cos(x * half)]
  const qy: Quaternion = [0, Math.sin(y * half), 0, Math.cos(y * half)]
  const qz: Quaternion = [0, 0, Math.sin(z * half), Math.cos(z * half)]
  return multiplyRotation(qy, multiplyRotation(qx, qz))
}

type ObjectTransform = Pick<StudioObject, 'parent' | 'key' | 'position' | 'rotation' | 'scale'> &
  Partial<Pick<StudioObject, 'kind'>>
interface RootRig {
  readonly generation: number
  readonly definition?: { readonly scalable: boolean }
}

function scaleEnabled(kind: number | undefined, rig: RootRig | number | null) {
  switch (kind) {
    case 0:
      return true
    case 1:
      return typeof rig === 'number' ? undefined : rig?.definition?.scalable
    case 2: // Light
    case 3: // Folder
    case 4: // Route
    case 5: // Camera
      return false
  }
}

function objectMount(
  object: ObjectTransform,
  parent: string | null,
  localGuide: readonly Channel[],
  rig: RootRig | number | null = null,
): StudioMount {
  const generation = typeof rig === 'number' ? rig : (rig?.generation ?? null)
  const enabled = scaleEnabled(object.kind, rig)
  const requested: Vector = enabled === false ? [1, 1, 1] : object.scale
  const compensate = parent !== null && enabled !== undefined
  return {
    id: 'object/' + object.key,
    parent,
    position: object.position,
    rotation:
      object.kind === 4 ? studioRouteRotation(object.rotation) : studioRotation(object.rotation),
    scale: compensate ? [1, 1, 1] : requested,
    ...(compensate && { worldScale: requested }),
    address: { objectKey: object.key, generation, kind: 'root', path: '', slot: null },
    localGuide: enabled === false ? localGuide.filter((axis) => axis !== 'scale') : localGuide,
    ...(enabled === false && { guideOnly: { scale: object.scale } }),
  }
}

export function studioRoot(
  object: ObjectTransform,
  localGuide: readonly Channel[],
  rig: RootRig | number | null = null,
) {
  if (object.parent !== null) throw new Error('Expected a Studio root')
  return objectMount(object, null, localGuide, rig)
}

export type HierarchyObject = ObjectTransform & Pick<StudioObject, 'kind' | 'attachment'>

export interface StudioBranch {
  /** Internal nodes belong to this object and precede their descendants. */
  readonly mounts: readonly StudioMount[]
  /** Actors use the saved point number. Items and routes have one unnamed child root. */
  readonly attachments: ReadonlyMap<number | null, string>
}

/** Folder children attach directly. Items, actors and routes need their actual child transform. */
export function studioHierarchy(
  objects: readonly HierarchyObject[],
  axes: (object: HierarchyObject) => readonly Channel[],
  rigs?: ReadonlyMap<number, RootRig>,
  assemble?: (root: StudioMount, object: HierarchyObject) => StudioBranch | undefined,
) {
  const children = new Map<number | null, HierarchyObject[]>()
  const pending = new Map<number, HierarchyObject>()
  for (const object of objects) {
    if (pending.has(object.key)) throw new Error('Duplicate Studio object key')
    pending.set(object.key, object)
    const group = children.get(object.parent) ?? []
    group.push(object)
    children.set(object.parent, group)
  }
  const queue: { object: HierarchyObject; parent: string | null }[] = []
  for (const object of children.get(null) ?? [])
    if (object.attachment === null) queue.push({ object, parent: null })
  const mounts: StudioMount[] = []
  const unavailable: { key: number; parent: number; attachment: number | null }[] = []
  const ids = new Set<string>()
  for (const { object, parent } of queue) {
    const rig = object.kind === 0 || object.kind === 1 ? rigs?.get(object.key) : null
    const root = objectMount(object, parent, axes(object), rig)
    if (ids.has(root.id)) throw new Error('Duplicate Studio root ' + root.id)
    ids.add(root.id)
    mounts.push(root)
    pending.delete(object.key)
    const branch = assemble?.(root, object)
    if (branch) {
      const local = new Set([root.id])
      for (const node of branch.mounts) {
        if (!node.id || ids.has(node.id) || node.parent === null || !local.has(node.parent))
          throw new Error('Invalid Studio branch at ' + node.id)
        if (
          node.address &&
          (node.address.objectKey !== object.key ||
            node.address.generation !== root.address!.generation)
        )
          throw new Error('Stale Studio branch at ' + node.id)
        local.add(node.id)
        ids.add(node.id)
        mounts.push(node)
      }
      for (const [point, id] of branch.attachments) {
        if (
          !local.has(id) ||
          (object.kind === 0 ? point === null || id === root.id : point !== null)
        )
          throw new Error('Invalid Studio attachment ' + id)
      }
    }
    for (const child of children.get(object.key) ?? []) {
      const target =
        object.kind === 3 && child.attachment === null
          ? root.id
          : branch?.attachments.get(child.attachment)
      if (target !== undefined) queue.push({ object: child, parent: target })
      else unavailable.push({ key: child.key, parent: object.key, attachment: child.attachment })
    }
  }
  return { mounts, unmounted: [...pending.values()], unavailable }
}

function channel({ channel }: StudioTarget): Channel | undefined {
  switch (channel) {
    case 'guideObjectPos':
    case 'bonePos':
      return 'position'
    case 'guideObjectRot':
    case 'boneRot':
      return 'rotation'
    case 'guideObjectScale':
    case 'boneScale':
      return 'scale'
  }
}

export function studioAddress({
  objectKey,
  kind,
  path,
  slot,
  generation,
}: NonNullable<StudioMount['address']>) {
  return JSON.stringify([objectKey, kind, path, slot, generation])
}

/** Project native records onto one mounted hierarchy, keeping source IDs for diagnostics and mute. */
export function mountStudioMotion(
  bound: ReturnType<typeof studioMotion>,
  sceneId: string,
  mounts: readonly StudioMount[],
  // A hidden actor can still run ExpressionBone. Override the scene default
  // when the runtime registry changes independently of the object list.
  pass: 'guides' | 'expressions' = bound.hasActors ? 'expressions' : 'guides',
) {
  if (sceneId !== bound.sceneId) throw new Error('Stale Studio scene')
  const byAddress = new Map<string, StudioMount>()
  const channels = new Map<string, TransformBinding>()
  const base = new Map<string, Property>()
  const nodes = mounts.map((mount) => {
    const { id, parent } = mount
    if (!id || channels.has(id)) throw new Error('Invalid Studio mount ' + id)
    if (mount.address) {
      const key = studioAddress(mount.address)
      if (byAddress.has(key)) throw new Error('Ambiguous Studio mount ' + id)
      byAddress.set(key, mount)
    }
    function bind(key: Channel | 'worldScale') {
      const target = JSON.stringify([sceneId, id, key])
      base.set(target, mount[key]!)
      return target
    }
    const node = {
      id,
      parent,
      position: bind('position'),
      rotation: bind('rotation'),
      scale: bind('scale'),
      ...(mount.worldScale && {
        scaleGuide: {
          id: 'GuideObject/' + id,
          owner: 'GuideObject',
          source: bind('worldScale'),
          priority: 0,
        },
      }),
    }
    channels.set(id, node)
    return node
  })
  const resolve = (target: StudioTarget) => byAddress.get(studioAddress(target))
  const tracks: MotionTrack[] = []
  const speeds = new Map<number, StudioTarget>()
  const guideOnly: { id: string; target: string; mount: string; axis: Channel }[] = []
  const unbound: { id: string; reason: string }[] = bound.issues.map(({ track, reason }) => ({
    id: track.id,
    reason,
  }))
  for (const track of bound.tracks) {
    const target = bound.targets.get(track.id)!
    const axis = channel(target)
    if (!axis) {
      if (target.kind === 'clock' && target.objectKey !== null) speeds.set(target.objectKey, target)
      tracks.push(track)
      continue
    }
    const mount = resolve(target)
    if (!mount) {
      unbound.push({ id: track.id, reason: 'Missing mounted transform' })
      continue
    }
    // KKPE forwards rotations to the guide only when the corresponding FK control is active.
    const guide =
      target.owner === 'Timeline' || (target.channel === 'boneRot' && mount.activeFK === true)
    if (guide && !mount.localGuide?.includes(axis)) {
      const saved = mount.guideOnly?.[axis]
      if (target.owner === 'Timeline' && saved) {
        base.set(track.target, saved)
        tracks.push(track)
        guideOnly.push({ id: track.id, target: track.target, mount: mount.id, axis })
        continue
      }
      unbound.push({ id: track.id, reason: 'Missing local guide for ' + axis })
      continue
    }
    const node = channels.get(mount.id)!
    tracks.push({
      ...track,
      target: guide && axis === 'scale' && node.scaleGuide ? node.scaleGuide.source : node[axis],
      stage: guide ? 'target' : 'override',
    })
  }
  const clocks = new Map<number, NonNullable<MotionTrack['clock']>>()
  const animators = new Map<string, StudioAnimatorBinding>()
  const constraints: Constraint[] = []
  for (const mount of mounts) {
    const route = mount.route
    if (route) {
      for (const axis of ['position', 'rotation'] as const) {
        tracks.push({
          id: 'StudioRoute/' + mount.id + '/' + axis,
          owner: 'StudioRoute',
          group: 'route',
          target: channels.get(mount.id)![axis],
          stage: 'motion',
          priority: 0,
          sample: (time, phase) => route(time, phase)[axis],
        })
      }
    } else if (mount.followStart) {
      const start = channels.get(mount.followStart)
      if (!start) throw new Error('Missing Studio route start at ' + mount.id)
      constraints.push({
        id: 'StudioRoute/' + mount.id + '/follow',
        owner: 'StudioRoute',
        source: start.rotation,
        target: channels.get(mount.id)!.rotation,
        priority: 0,
      })
    }
    if (!mount.animation) continue
    const key = mount.address?.objectKey
    if (key == null) throw new Error('Missing animation owner at ' + mount.id)
    let clock = clocks.get(key)
    if (!clock) {
      const speed = speeds.get(key)
      if (speed && speed.generation !== mount.address!.generation)
        throw new Error('Stale animation speed target at ' + mount.id)
      clock = { target: speed?.id ?? null, fallback: mount.animation.rate }
      clocks.set(key, clock)
    }
    for (const axis of ['position', 'rotation', 'scale'] as const) {
      const sample = mount.animation.axes[axis]
      if (!sample || (axis === 'rotation' && mount.activeFK)) continue
      const id = 'Animator/' + mount.id + '/' + axis
      const native = mount.animation.native?.[axis]
      if (native) animators.set(id, native)
      tracks.push({
        id,
        owner: 'Animator',
        group: 'item',
        target: channels.get(mount.id)![axis],
        stage: 'motion',
        priority: 0,
        clock,
        sample,
      })
    }
  }
  const { links, issues } = studioConstraints(bound, (t) => resolve(t)?.id)
  const guides = new Map<string, readonly Channel[]>()
  const constraintTargets = new Map<string, StudioMount>()
  if (links.length) {
    const targets = new Set(links.map((link) => link.target))
    const sources = new Set(links.map((link) => link.source))
    for (const mount of byAddress.values()) {
      if (targets.has(mount.id)) constraintTargets.set(mount.id, mount)
      else if (!sources.has(mount.id)) continue
      if (mount.address!.kind === 'root')
        guides.set(
          mount.id,
          mount.guideOnly?.scale ? ['position', 'rotation'] : ['position', 'rotation', 'scale'],
        )
      else if (mount.localGuide) guides.set(mount.id, mount.localGuide)
    }
  }
  const selected = pass === 'guides' ? studioGuideLinks(links, guides) : { links, suppressed: [] }
  return {
    tracks,
    constraints,
    animators,
    base,
    world: { nodes, links: selected.links, reflectRotations: true },
    // Commands act on the original records even if this pass suppresses an axis.
    constraintLinks: links,
    constraintTargets,
    constraintGuides: guides,
    constraintPass: pass,
    suppressed: selected.suppressed,
    channels,
    unbound,
    guideOnly,
    constraintIssues: issues,
  }
}
