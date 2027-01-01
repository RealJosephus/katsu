import type { MeshBounds, UnityMesh } from '../assets/mesh'
import { transformMatrix, type Quaternion, type Vector } from '../assets/transforms'

type Mesh = Pick<UnityMesh, 'positions' | 'joints' | 'weights' | 'inverseBind'>
type Pose = readonly Float64Array[]

export interface WardrobeBounds {
  /** Maker joint index or a Transform in a separately mounted source hierarchy. */
  readonly root: number | bigint
  readonly updateWhenOffscreen: boolean
  /** Rigid meshes and unmodified accessory skins retain their own boxes. */
  readonly assigned?: MeshBounds
  /** Null selects a fixed box instead of a per-bone enclosure. */
  readonly joints: readonly { bone: number; box: MeshBounds }[] | null
}

interface BoundsOptions {
  readonly assigned?: MeshBounds
  readonly source?: ReadonlyMap<bigint, Float64Array>
}

// ChaControl assigns size (2, 2, 2). The stored AABB uses half extents.
const standard: MeshBounds = Object.freeze({
  center: Object.freeze([0, Math.fround(-0.2), 0] as const),
  extent: Object.freeze([1, 1, 1] as const),
})

function check(box: MeshBounds) {
  if (
    box.center.length !== 3 ||
    box.extent.length !== 3 ||
    !box.center.every((v) => Number.isFinite(Math.fround(v))) ||
    !box.extent.every((v) => v >= 0 && Number.isFinite(Math.fround(v)))
  )
    throw new Error('Invalid wardrobe bounds')
  return box
}

function matrix(m: Float64Array | undefined) {
  if (
    !m ||
    m.length !== 16 ||
    m[3] !== 0 ||
    m[7] !== 0 ||
    m[11] !== 0 ||
    m[15] !== 1 ||
    !m.every(Number.isFinite)
  )
    throw new Error('Invalid wardrobe bounds matrix')
  return m
}

function interval() {
  return { low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity] }
}

function finish({ low, high }: ReturnType<typeof interval>): MeshBounds {
  const center = (i: number) => (high[i]! + low[i]!) * 0.5
  const extent = (i: number) => (high[i]! - low[i]!) * 0.5
  return check({
    center: [center(0), center(1), center(2)],
    extent: [extent(0), extent(1), extent(2)],
  })
}

/** Build the influence boxes once in bone space. Even very small positive
 * weights include the whole point. The GPU still uses the original weights. */
export function createWardrobeBounds(
  mesh: Mesh,
  bones: readonly number[],
  root: number | bigint,
  updateWhenOffscreen: boolean,
): WardrobeBounds {
  if (bones.some((index) => !Number.isSafeInteger(index) || index < -1))
    throw new Error('Invalid wardrobe bounds target')
  if (!updateWhenOffscreen || !bones.some((index) => index >= 0))
    return { root, updateWhenOffscreen, joints: null }
  const { positions, weights, joints, inverseBind } = mesh
  if (
    positions.length % 3 ||
    weights.length !== (positions.length / 3) * 4 ||
    joints.length !== weights.length ||
    inverseBind.length % 16
  )
    throw new Error('Invalid wardrobe bounds geometry')
  const slots = new Map<number, ReturnType<typeof interval>>()
  for (let i = 0; i < weights.length; i++) {
    const weight = weights[i]!
    if (!Number.isFinite(weight)) throw new Error('Invalid wardrobe bounds weight')
    if (weight <= 0) continue
    const slot = joints[i]!
    if (slot < 0 || slot >= bones.length || slot >= inverseBind.length / 16)
      throw new Error('Invalid wardrobe bounds slot ' + slot)
    let box = slots.get(slot)
    if (!box) {
      box = interval()
      slots.set(slot, box)
    }
    const at = Math.floor(i / 4) * 3
    const x = positions[at]!,
      y = positions[at + 1]!,
      z = positions[at + 2]!
    for (let axis = 0; axis < 3; axis++) {
      const b = slot * 16 + axis
      const point =
        inverseBind[b]! * x +
        inverseBind[b + 4]! * y +
        inverseBind[b + 8]! * z +
        inverseBind[b + 12]!
      box.low[axis] = Math.min(box.low[axis]!, point)
      box.high[axis] = Math.max(box.high[axis]!, point)
    }
  }
  if (!slots.size) throw new Error('No positive wardrobe bounds weights')
  return {
    root,
    updateWhenOffscreen,
    joints: Array.from(slots, ([slot, range]) => ({ bone: bones[slot]!, box: finish(range) })),
  }
}

function project(box: MeshBounds, m: Float64Array) {
  const [x, y, z] = box.center,
    [a, b, c] = box.extent
  const center = (i: number) => m[i]! * x + m[i + 4]! * y + m[i + 8]! * z + m[i + 12]!
  const extent = (i: number) =>
    Math.abs(m[i]!) * a + Math.abs(m[i + 4]!) * b + Math.abs(m[i + 8]!) * c
  return check({
    center: [center(0), center(1), center(2)],
    extent: [extent(0), extent(1), extent(2)],
  })
}

function rootMatrix(root: number | bigint, pose: Pose, options: BoundsOptions) {
  return matrix(typeof root === 'number' ? pose[root] : options.source?.get(root))
}

/** Use this for camera visibility. A missing slot in a partially bound
 * palette contributes its untransformed influence box in Unity 5.6.
 * The separate skin binding must still reject missing weighted joints. */
export function wardrobeWorldBounds(
  bounds: WardrobeBounds,
  pose: Pose,
  options: BoundsOptions = {},
): MeshBounds {
  if (!bounds.joints)
    return project(
      check(options.assigned ?? bounds.assigned ?? standard),
      rootMatrix(bounds.root, pose, options),
    )
  const { low, high } = interval()
  for (const { bone, box } of bounds.joints) {
    const { center, extent } = bone === -1 ? box : project(box, matrix(pose[bone]))
    for (let i = 0; i < 3; i++) {
      low[i] = Math.min(low[i]!, center[i]! - extent[i]!)
      high[i] = Math.max(high[i]!, center[i]! + extent[i]!)
    }
  }
  return finish({ low, high })
}

/** Transform.rotation is independent of signed scale and inherited shear.
 * Reconstructing it by normalizing the columns loses that distinction. */
export function wardrobeLocalBounds(
  bounds: WardrobeBounds,
  pose: Pose,
  rootRotation: Quaternion,
  options: BoundsOptions = {},
): MeshBounds {
  const assigned = options.assigned ?? bounds.assigned ?? standard
  if (!bounds.updateWhenOffscreen) return check(assigned)
  const root = rootMatrix(bounds.root, pose, options)
  const [x, y, z, w] = rootRotation
  const length = Math.hypot(x, y, z, w)
  if (!Number.isFinite(length) || Math.abs(length - 1) > 1e-4)
    throw new Error('Invalid wardrobe root rotation')
  const inverse = transformMatrix({
    id: 'wardrobe root',
    position: [0, 0, 0],
    scale: [1, 1, 1],
    rotation: [-x / length, -y / length, -z / length, w / length],
  })
  if (bounds.joints) {
    const { center, extent } = wardrobeWorldBounds(bounds, pose)
    const relative: Vector = [center[0] - root[12]!, center[1] - root[13]!, center[2] - root[14]!]
    return project({ center: relative, extent }, inverse)
  }
  // With no target at all, apply residual scale and shear directly to
  // the assigned box. Enclosing a world box first would inflate it twice.
  const residual = new Float64Array(16)
  for (let col = 0; col < 12; col += 4)
    for (let i = 0; i < 3; i++)
      residual[col + i] =
        inverse[i]! * root[col]! +
        inverse[i + 4]! * root[col + 1]! +
        inverse[i + 8]! * root[col + 2]!
  return project(check(assigned), residual)
}
