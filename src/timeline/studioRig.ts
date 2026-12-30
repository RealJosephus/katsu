import { multiplyRotation, type Quaternion, type Vector } from '../assets/transforms'
import type { StudioObject } from '../formats/studio'
import type { MotionTrack } from './motion'
import type { Property } from './property'
import type { studioMotion } from './studio'
import { studioConstraints } from './studioConstraints'
import type { StudioTarget } from './targets'
import type { TransformBinding } from './world'

type Channel = 'position' | 'rotation' | 'scale'

export interface StudioMount {
  readonly id: string
  readonly parent: string | null
  readonly position: Vector
  readonly rotation: Quaternion
  readonly scale: Vector
  /** Unaddressed ancestors still participate in world-space evaluation. */
  readonly address?: Pick<StudioTarget, 'objectKey' | 'kind' | 'path' | 'slot' | 'generation'>
  /** Only axes known to drive this local transform. Detached guides use their own mount. */
  readonly localGuide?: readonly Channel[]
  readonly activeFK?: boolean
}

/** Native changeAmount Euler angles apply Z, then X, then Y in degrees. */
export function studioRotation([x, y, z]: Vector): Quaternion {
  const half = Math.PI / 360
  const qx: Quaternion = [Math.sin(x * half), 0, 0, Math.cos(x * half)]
  const qy: Quaternion = [0, Math.sin(y * half), 0, Math.cos(y * half)]
  const qz: Quaternion = [0, 0, Math.sin(z * half), Math.cos(z * half)]
  return multiplyRotation(qy, multiplyRotation(qx, qz))
}

/** Only top-level objects have an unambiguous scene parent before mounting attachments. */
export function studioRoot(
  object: Pick<StudioObject, 'parent' | 'key' | 'position' | 'rotation' | 'scale'>,
  localGuide: readonly Channel[],
  generation: number | null = null,
): StudioMount {
  if (object.parent !== null) throw new Error('Expected a Studio root')
  return {
    id: 'object/' + object.key,
    parent: null,
    position: object.position,
    rotation: studioRotation(object.rotation),
    scale: object.scale,
    address: { objectKey: object.key, generation, kind: 'root', path: '', slot: null },
    localGuide,
  }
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

function address({ objectKey, kind, path, slot, generation }: NonNullable<StudioMount['address']>) {
  return JSON.stringify([objectKey, kind, path, slot, generation])
}

/** Project native records onto one mounted hierarchy, keeping source IDs for diagnostics and mute. */
export function mountStudioMotion(
  bound: ReturnType<typeof studioMotion>,
  sceneId: string,
  mounts: readonly StudioMount[],
) {
  if (sceneId !== bound.sceneId) throw new Error('Stale Studio scene')
  const byAddress = new Map<string, StudioMount>()
  const channels = new Map<string, TransformBinding>()
  const base = new Map<string, Property>()
  const nodes = mounts.map((mount) => {
    const { id, parent } = mount
    if (!id || channels.has(id)) throw new Error('Invalid Studio mount ' + id)
    if (mount.address) {
      const key = address(mount.address)
      if (byAddress.has(key)) throw new Error('Ambiguous Studio mount ' + id)
      byAddress.set(key, mount)
    }
    function bind(key: Channel) {
      const target = JSON.stringify([sceneId, id, key])
      base.set(target, mount[key])
      return target
    }
    const node = {
      id,
      parent,
      position: bind('position'),
      rotation: bind('rotation'),
      scale: bind('scale'),
    }
    channels.set(id, node)
    return node
  })
  const resolve = (target: StudioTarget) => byAddress.get(address(target))
  const tracks: MotionTrack[] = []
  const unbound: { id: string; reason: string }[] = bound.issues.map(({ track, reason }) => ({
    id: track.id,
    reason,
  }))
  for (const track of bound.tracks) {
    const target = bound.targets.get(track.id)!
    const axis = channel(target)
    if (!axis) {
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
      unbound.push({ id: track.id, reason: 'Missing local guide for ' + axis })
      continue
    }
    tracks.push({
      ...track,
      target: channels.get(mount.id)![axis],
      stage: guide ? 'target' : 'override',
    })
  }
  const { links, issues } = studioConstraints(bound, (t) => resolve(t)?.id)
  return { tracks, base, world: { nodes, links }, channels, unbound, constraintIssues: issues }
}
