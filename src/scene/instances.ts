import type { Origin } from '../io/source'
import type { Drawable } from '../gpu/viewport'
import type { SkinFrame } from '../gpu/skinInput'
import { packPlacement } from '../gpu/placement'
import type { GeometryScene } from './geometry'
import { createPose, type PoseFrame } from './pose'
import { bindAnimation, type SceneAnimation } from './animation'

type LocalPose = Omit<PoseFrame, 'revision'>
type Animator = ReturnType<typeof bindAnimation>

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
  const cache = new Map<
    number,
    { transform: Float32Array | undefined; local: LocalPose; frame: SkinFrame }
  >()
  function frame(index: number, local: LocalPose, transform: Float32Array | undefined): SkinFrame {
    const last = cache.get(index)
    if (last && last.transform === transform && last.local === local) return last.frame
    const frame = {
      ...local,
      revision: (last?.frame.revision ?? 0) + 1,
      ...(transform && { placement: transform }),
    }
    cache.set(index, { transform, local, frame })
    return frame
  }
  return {
    instance,
    nextId,
    pose,
    scene,
    parts,
    place,
    frame,
    get placement() {
      return placement
    },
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
  let animation:
    (Pick<SceneAnimation, 'current' | 'motion'> & { bindings: Map<Instance, Animator> }) | undefined
  let nextId = 1

  function current(instance: Instance) {
    const entry = active.get(instance.id)
    if (entry?.instance !== instance) throw new Error('Stale geometry instance')
    return entry
  }

  function attach(id: string, origin: Origin, scene: GeometryScene) {
    const entry = bind(id, origin, scene, nextId)
    const previous = active.get(id)
    if (previous) animation?.bindings.delete(previous.instance)
    nextId = entry.nextId
    active.set(id, entry)
    return entry.instance
  }

  function setAnimation(input?: SceneAnimation) {
    if (!input) {
      animation = undefined
      return
    }
    const bindings = new Map<Instance, Animator>()
    for (const { instance, routes } of input.bindings) {
      const { scene, pose } = current(instance)
      if (bindings.has(instance)) throw new Error('Duplicate animation binding')
      bindings.set(instance, bindAnimation(scene, pose, routes))
    }
    animation = { current: input.current, motion: input.motion, bindings }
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
      const source = animation
      const motion = source?.motion.sample(source.current())
      const poses = new Map<Binding, ReturnType<Animator>>()
      const revisions: { entry: Binding; pose: number; placement: number }[] = []
      for (const entry of bindings) {
        current(entry.instance)
        const animate = source?.bindings.get(entry.instance)
        poses.set(
          entry,
          animate && motion
            ? animate(motion, entry.placement)
            : { locals: entry.pose.frames(), placement: entry.placement },
        )
        revisions.push({ entry, pose: entry.pose.revision, placement: entry.version })
      }
      const frames = rows.map(({ entry, part }) => {
        const { locals, placement } = poses.get(entry)!
        return entry.frame(part, locals[part]!, placement)
      })
      return {
        frames,
        motion,
        resolve(objectId: number) {
          if (source !== animation || source?.current() !== motion?.frame)
            throw new Error('Stale animation sample')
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
    setAnimation,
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
      animation?.bindings.delete(instance)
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
