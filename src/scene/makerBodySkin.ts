import { resolveBundleObject, type openSerializedBundle } from '../assets/bundleObject'
import { readObjectFields } from '../assets/objectFields'
import { assertOrigin } from '../io/source'
import { makerMaterialArchive, type HeadMaterial } from './makerHeadMaterials'
import { makerLerp } from './makerMath'
import type { MakerSkeleton } from './makerSkeleton'
import type { readLinkedSkinPrefab } from './unity'
import { assignWardrobeWeights } from './wardrobeBones'

type Prefab = Awaited<ReturnType<typeof readLinkedSkinPrefab>>
type Bundle = Awaited<ReturnType<typeof openSerializedBundle>>

export interface MakerBodyNormals {
  readonly min: Float32Array
  readonly max: Float32Array
}

/** The female high-poly skin has two authored normal fields. The blend
 * saturates at half size and does not normalize or replace the tangents. */
export function makerBodyNormals({ min, max }: MakerBodyNormals, size: number) {
  if (
    !min.length ||
    min.length % 3 ||
    min.length !== max.length ||
    !Number.isFinite(Math.fround(size))
  )
    throw new Error('Invalid Maker body normal blend')
  const rate = Math.min(1, Math.max(0, Math.fround(size) * 2))
  return min.map((v, i) => makerLerp(v, max[i]!, rate))
}

async function readNormals({ stream, file }: Bundle, count: number, signal?: AbortSignal) {
  const name = 'p_cf_body_00_Nml'
  const { pathId } = await resolveBundleObject(stream, file, name, 114, signal)
  const data = await readObjectFields(stream, file, pathId, signal)
  if (
    data.links.name !== name ||
    data.count('data', 'Param') !== 1 ||
    data.text('data[0].ObjectName') !== 'o_body_a'
  )
    throw new Error('Mismatched Maker body normal target')
  function read(field: string) {
    if (data.count(field, 'Vector3f') !== count)
      throw new Error('Mismatched Maker body normal count')
    const values = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      const p = field + '[' + i + '].'
      values[i * 3] = data.float(p + 'x')
      values[i * 3 + 1] = data.float(p + 'y')
      values[i * 3 + 2] = data.float(p + 'z')
    }
    return values
  }
  return { min: read('data[0].NormalMin'), max: read('data[0].NormalMax') }
}

/** Resolve the visible body and its separate shadow-only child by
 * hierarchy. The male silhouette export is a different renderer. */
export function makerBodyParts({ hierarchy, parts }: Prefab, sex: 0 | 1) {
  const { nodes, roots } = hierarchy
  const root = nodes.get(roots[0]!)
  const female = sex === 1
  if (roots.length !== 1 || root?.name !== (female ? 'p_cf_body_00' : 'p_cm_body_00'))
    throw new Error('Mismatched Maker body prefab')
  function select(name: string, shadow: boolean) {
    const matches = parts.filter((p) => nodes.get(p.rig.transformId)?.name === name)
    const part = matches[0]
    if (matches.length !== 1 || part?.kind !== 'skinned')
      throw new Error('Missing or ambiguous Maker body renderer: ' + name)
    const { mesh, rig } = part
    const node = nodes.get(rig.transformId)!
    const section = mesh.submeshes[0]
    if (
      !part.enabled ||
      !node.activeInHierarchy ||
      node.layer !== (shadow ? 11 : 10) ||
      mesh.name !== name ||
      mesh.blendShapes.channels.length ||
      mesh.submeshes.length !== 1 ||
      section?.topology !== 0 ||
      section.firstIndex !== 0 ||
      section.indexCount !== mesh.indices.length ||
      rig.materials.length !== 1 ||
      !rig.materials[0] ||
      rig.shadows?.casting !== (shadow ? 3 : 1) ||
      rig.shadows.receive !== !shadow
    )
      throw new Error('Unsupported Maker body renderer: ' + name)
    return part
  }
  const skin = select('o_body_a', false)
  const shadow = select(female ? 'o_shadowcaster' : 'o_shadowcaster_cm', true)
  const group = nodes.get(nodes.get(skin.rig.transformId)!.parent!)
  const owner = group && nodes.get(group.parent!)
  if (
    group?.name !== (female ? 'n_body' : 'n_cm_body') ||
    owner?.name !== 'cf_o_root' ||
    owner.parent !== root.id ||
    nodes.get(shadow.rig.transformId)!.parent !== skin.rig.transformId
  )
    throw new Error('Invalid Maker body hierarchy')
  return [skin, shadow] as const
}

export async function readMakerBodySkin(
  bundle: Bundle,
  scene: Prefab,
  sex: 0 | 1,
  signal?: AbortSignal,
) {
  const parts = makerBodyParts(scene, sex)
  const normals =
    sex === 1 ? await readNormals(bundle, parts[0].mesh.vertexCount, signal) : undefined
  return { hierarchy: scene.hierarchy, parts, sex, normals }
}

export function bindMakerBodySkin(
  source: Awaited<ReturnType<typeof readMakerBodySkin>> & {
    readonly materials?: ReadonlyMap<bigint, readonly HeadMaterial[]> | undefined
  },
  skeleton: MakerSkeleton,
) {
  const { parts, normals } = source
  const { assigned, removed } = assignWardrobeWeights(source, skeleton.body)
  function bind(part: (typeof parts)[number]) {
    const { rig, mesh } = part
    assertOrigin(source.hierarchy.origin, rig.origin)
    assertOrigin(rig.origin, mesh.range)
    const slots = source.materials?.get(rig.rendererId)
    const material = slots?.[0]
    if (source.materials) {
      const link = rig.materials[0]
      if (
        !link ||
        slots?.length !== 1 ||
        !material ||
        material.material.pathId !== (typeof link === 'bigint' ? link : link.pathId) ||
        (typeof link !== 'bigint' && material.archive !== makerMaterialArchive(link.external.path))
      )
        throw new Error('Mismatched Maker body material')
      if (typeof link === 'bigint') assertOrigin(rig.origin, material.material.range)
    }
    const binding = assigned.get(rig.rendererId)
    if (
      !binding ||
      binding.part !== part ||
      binding.rootBone !== skeleton.rootBone ||
      binding.bones.some((index) => index < 0 || index >= skeleton.nodes.length) ||
      new Set(binding.bones).size !== rig.bones.length ||
      rig.bones.some((id) => id === null || !removed.has(id))
    )
      throw new Error('Incomplete Maker body skin assignment')
    // Keep unweighted slots in source order. The male palette contains
    // one more Transform than the mesh has inverse bind matrices.
    const geometry = binding.skin()
    return { part, geometry, material, indices: Uint32Array.from(mesh.indices) }
  }
  const skin = bind(parts[0])
  const shadow = bind(parts[1])
  if (
    !!normals !== (source.sex === 1) ||
    (normals && normals.min.length !== skin.geometry.positions.length)
  )
    throw new Error('Mismatched Maker body normal source')
  function sample(size: number) {
    return normals ? { ...skin.geometry, normals: makerBodyNormals(normals, size) } : skin.geometry
  }
  return { skin, shadow, sample }
}
