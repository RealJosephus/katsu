import type { Origin } from '../io/source'
import type { Drawable } from '../gpu/viewport'
import type { SkinFrame } from '../gpu/skinInput'
import { packPlacement } from '../gpu/placement'
import type { GeometryScene } from './geometry'
import { createPose, type PoseFrame } from './pose'

/** Document identity survives a source replacement. The binding object does not. */
export interface Instance {
  readonly id: string
  readonly origin: Origin
}

export interface VisiblePart {
  readonly instance: Instance
  readonly part: number
  /** Source ordinals, in draw order. Omit for all material ranges. */
  readonly sections?: readonly number[]
}

export interface Selection {
  readonly instance: Instance
  readonly part: number
  readonly section: number
}

function bind(id: string, origin: Origin, scene: GeometryScene, firstId: number) {
  if (
    !id ||
    !origin.token ||
    !origin.version ||
    !Number.isSafeInteger(origin.size) ||
    origin.size < 0
  )
    throw new RangeError('Invalid geometry origin or instance ID')
  if (!scene.parts.length) throw new RangeError('No instance parts')
  const instance: Instance = Object.freeze({
    id,
    origin: Object.freeze({ token: origin.token, version: origin.version, size: origin.size }),
  })
  let nextId = firstId
  const parts = scene.parts.map(({ mesh }) => {
    if (!mesh.submeshes.length || nextId + mesh.submeshes.length > 0x100000000)
      throw new RangeError('Invalid surface count')
    const ids = mesh.submeshes.map(() => nextId++)
    return { mesh, ids }
  })
  const pose = createPose(scene)
  let placement: Float32Array | undefined
  let version = 0
  function place(matrix?: Float32Array) {
    if (!matrix && !placement) return
    if (matrix) {
      packPlacement(matrix)
      if (placement && matrix.every((v, i) => v === placement![i])) return
    }
    placement = matrix?.slice()
    version++
  }
  const cache = new Map<number, { version: number; local: PoseFrame; frame: SkinFrame }>()
  function frame(index: number, local: PoseFrame): SkinFrame {
    const last = cache.get(index)
    if (last && last.version === version && last.local === local) return last.frame
    const frame = {
      ...local,
      revision: (last?.frame.revision ?? 0) + 1,
      ...(placement && { placement }),
    }
    cache.set(index, { version, local, frame })
    return frame
  }
  return {
    instance,
    nextId,
    pose,
    parts,
    place,
    frame,
    get version() {
      return version
    },
  }
}

/**
 * Own instance-local poses and pick IDs independently of draw order and GPU lifetime.
 * A layout is immutable. Rebuild it on visibility or topology changes and resample
 * the same layout for pose or placement changes.
 */
export function createInstances() {
  type Binding = ReturnType<typeof bind>
  const active = new Map<string, Binding>()
  let nextId = 1

  function current(instance: Instance) {
    const entry = active.get(instance.id)
    if (entry?.instance !== instance) throw new Error('Stale geometry instance')
    return entry
  }

  function attach(id: string, origin: Origin, scene: GeometryScene) {
    const entry = bind(id, origin, scene, nextId)
    nextId = entry.nextId
    active.set(id, entry)
    return entry.instance
  }

  function layout(visible: readonly VisiblePart[]) {
    if (!visible.length) throw new RangeError('No visible parts')
    const bindings = new Set<Binding>()
    const selections = new Map<number, Selection>()
    const surfaceIds: number[] = []
    const sources: Drawable[] = []
    const rows = visible.map(({ instance, part, sections }) => {
      const entry = current(instance)
      const source = entry.parts[part]
      if (!source) throw new RangeError('Unknown instance part')
      bindings.add(entry)
      const indices = sections ?? source.ids.map((_, i) => i)
      if (!indices.length) throw new RangeError('No visible surfaces')
      const submeshes = indices.map((section) => {
        const id = source.ids[section]
        if (id === undefined) throw new RangeError('Unknown instance surface')
        if (selections.has(id)) throw new Error('Duplicate visible surface')
        selections.set(id, Object.freeze({ instance, part, section }))
        surfaceIds.push(id)
        return source.mesh.submeshes[section]!
      })
      sources.push({ ...source.mesh, submeshes })
      return { entry, part }
    })

    function sample() {
      const poses = new Map<Binding, readonly PoseFrame[]>()
      const revisions: { entry: Binding; pose: number; placement: number }[] = []
      for (const entry of bindings) {
        current(entry.instance)
        poses.set(entry, entry.pose.frames())
        revisions.push({ entry, pose: entry.pose.revision, placement: entry.version })
      }
      const frames = rows.map(({ entry, part }) => entry.frame(part, poses.get(entry)![part]!))
      return {
        frames,
        resolve(objectId: number) {
          // A moved occluder can also invalidate an otherwise unchanged hit.
          for (const { entry, pose, placement } of revisions) {
            if (current(entry.instance).version !== placement || entry.pose.revision !== pose)
              throw new Error('Stale scene sample')
          }
          if (objectId === 0) return null
          const selection = selections.get(objectId)
          if (!selection) throw new RangeError('Unknown visible surface ID')
          return selection
        },
      }
    }

    return { sources: Object.freeze(sources), surfaceIds: Object.freeze(surfaceIds), sample }
  }
  return {
    add(id: string, origin: Origin, scene: GeometryScene) {
      if (active.has(id)) throw new Error('Duplicate geometry instance')
      return attach(id, origin, scene)
    },
    replace(instance: Instance, origin: Origin, scene: GeometryScene) {
      current(instance)
      return attach(instance.id, origin, scene)
    },
    remove(instance: Instance) {
      current(instance)
      active.delete(instance.id)
    },
    pose(instance: Instance) {
      return current(instance).pose
    },
    place(instance: Instance, matrix?: Float32Array) {
      current(instance).place(matrix)
    },
    layout,
  }
}
