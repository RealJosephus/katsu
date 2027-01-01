import type { MakerMesh } from '../gpu/maker'
import type { PrefabPart } from './unity'
import { createWardrobeBounds } from './wardrobeBounds'

type Geometry = Omit<MakerMesh, 'surfaces'>

/** A rigid part follows its renderer Transform. Express it with one joint
 * in the same GPU pipeline, preserving inverse-transpose normal handling. */
export function wardrobeGeometry(part: PrefabPart<unknown>, bones: readonly number[]): Geometry {
  const { mesh, rig } = part
  const name = rig.nodes.get(rig.transformId)!.name
  const uv = mesh.uv[0]
  if (!uv) throw new Error('Missing wardrobe UVs at renderer ' + rig.rendererId)
  const { positions, normals, tangents } = mesh
  if (part.kind === 'rigid') {
    const weights = new Float32Array(mesh.vertexCount * 4)
    for (let i = 0; i < weights.length; i += 4) weights[i] = 1
    return {
      name,
      bones,
      positions,
      normals,
      uv,
      weights,
      joints: new Int32Array(weights.length),
      inverseBind: Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1),
      basis: { tangents, normals: 'inverse-transpose' },
    }
  }
  const missing = part.slots.find((slot) => bones[slot] === -1)
  if (missing !== undefined)
    throw new Error(
      'Missing weighted Maker bone at renderer ' + rig.rendererId + ', slot ' + missing,
    )
  const { weights, joints, inverseBind } = mesh
  return {
    name,
    bones,
    positions,
    normals,
    weights,
    joints,
    inverseBind,
    uv,
    basis: { tangents, normals: 'linear' },
  }
}

/** Source bones are resolved by Transform identity in this instance. Two
 * accessories may use the same source file, names and PathIDs. */
export function localWardrobeGeometry(
  part: PrefabPart,
  indices: ReadonlyMap<bigint, number>,
): Geometry {
  const { rig, mesh } = part
  function index(id: bigint) {
    const i = indices.get(id)
    if (i === undefined) throw new Error('Missing mounted wardrobe Transform ' + id)
    return i
  }
  if (part.kind === 'rigid') {
    const root = index(rig.transformId)
    return {
      ...wardrobeGeometry(part, [root]),
      culling: { root, assigned: mesh.bounds, updateWhenOffscreen: false, joints: null },
    }
  }
  const bones = part.rig.bones.map((id) => (id === null ? -1 : (indices.get(id) ?? -1)))
  const geometry = wardrobeGeometry(part, bones)
  const { savedBounds, rootBone } = part.rig
  if (!savedBounds) return geometry
  const root = index(rootBone ?? rig.transformId)
  const bounds = createWardrobeBounds(mesh, bones, root, savedBounds.updateWhenOffscreen)
  if (bounds.joints) return { ...geometry, culling: bounds }
  if (!savedBounds.box)
    throw new Error('Invalid local wardrobe bounds at renderer ' + rig.rendererId)
  return { ...geometry, culling: { ...bounds, assigned: savedBounds.box } }
}
