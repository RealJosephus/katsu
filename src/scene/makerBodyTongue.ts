import { openSerializedBundle, resolveBundleObject } from '../assets/bundleObject'
import type { UnityDecoder } from '../assets/unity'
import type { ByteSource } from '../io/source'
import { readMakerBodySkin } from './makerBodySkin'
import { readMakerHeadMaterials, type HeadMaterialInputs } from './makerHeadMaterials'
import { bindMakerMouthPart } from './makerHeadMouth'
import { checkedFacialPart } from './makerHeadSurface'
import type { MakerSkeleton } from './makerSkeleton'
import { readLinkedSkinPrefab } from './unity'
import { assignWardrobeWeights } from './wardrobeBones'

type Prefab = Awaited<ReturnType<typeof readLinkedSkinPrefab>>

/** Mouth pattern 21 selects the high-poly body's tongue. The separate
 * p_tang2 prefab shares several joint names but has a different skin. */
export function bodyTonguePart({ hierarchy, parts }: Prefab, sex: 0 | 1) {
  function node(id: bigint | null) {
    return id === null ? undefined : hierarchy.nodes.get(id)
  }
  const name = sex === 1 ? 'p_cf_body_00' : 'p_cm_body_00'
  const root = node(hierarchy.roots[0]!)
  const matches = parts.filter((p) => node(p.rig.transformId)?.name === 'o_tang')
  const part = matches[0]
  if (!root || root.name !== name || part?.kind !== 'skinned' || matches.length !== 1)
    throw new Error('Missing or ambiguous Maker body tongue')
  const { rig, mesh } = part
  const transform = node(rig.transformId)!
  const group = node(transform.parent)
  const owner = group && node(group.parent)
  const joint = node(rig.rootBone)
  if (
    group?.name !== 'n_tang' ||
    owner?.name !== 'cf_o_root' ||
    owner.parent !== root.id ||
    joint?.name !== 'cf_j_tang_01' ||
    node(joint.parent)?.name !== 'cf_s_head' ||
    rig.bones.length !== 8 ||
    new Set(rig.bones).size !== rig.bones.length ||
    mesh.blendShapes.channels.length ||
    mesh.name !== 'o_tang'
  )
    throw new Error('Invalid Maker body tongue hierarchy')
  for (const id of rig.bones) {
    let source = node(id)
    while (source && source !== joint) source = node(source.parent)
    if (!source) throw new Error('Detached Maker body tongue bone')
  }
  return part
}

export async function readMakerBodyTongue(
  source: ByteSource,
  sex: 0 | 1,
  decode: UnityDecoder,
  images: Omit<HeadMaterialInputs, 'dependencies'>,
  signal?: AbortSignal,
) {
  return (await readMakerBody(source, sex, decode, images, false, signal)).tongue
}

/** Share one prefab and hierarchy walk between the body, its shadow
 * caster and the tongue used by the face controller. Supplying the
 * material archives also resolves the two body slots in the same pass. */
export async function readMakerBody(
  source: ByteSource,
  sex: 0 | 1,
  decode: UnityDecoder,
  images: Omit<HeadMaterialInputs, 'dependencies'> & {
    readonly dependencies?: readonly ByteSource[]
  },
  includeSkin: boolean,
  signal?: AbortSignal,
) {
  if (sex !== 0 && sex !== 1) throw new Error('Invalid Maker body selection')
  const bundle = await openSerializedBundle(source, decode, signal)
  const { stream, file } = bundle
  try {
    const name = sex === 1 ? 'p_cf_body_00' : 'p_cm_body_00'
    const root = await resolveBundleObject(stream, file, name, 1, signal)
    const scene = await readLinkedSkinPrefab(stream, file, root.pathId, signal)
    const part = bodyTonguePart(scene, sex)
    const body = includeSkin ? await readMakerBodySkin(bundle, scene, sex, signal) : undefined
    const surfaces = body && images.dependencies ? body.parts : undefined
    const materials = await readMakerHeadMaterials(
      bundle,
      surfaces ? [part, ...surfaces] : [part],
      { ...images, dependencies: images.dependencies ?? [] },
      decode,
      signal,
    )
    function slots(parts: Prefab['parts']) {
      return new Map(parts.map(({ rig }) => [rig.rendererId, materials.get(rig.rendererId)!]))
    }
    const tongue = { hierarchy: scene.hierarchy, parts: [part], materials: slots([part]), sex }
    const skin = body && { ...body, materials: surfaces && slots(surfaces) }
    return { tongue, skin }
  } finally {
    stream.clearCache()
  }
}

export function bindMakerBodyTongue(
  source: Awaited<ReturnType<typeof readMakerBodyTongue>>,
  skeleton: MakerSkeleton,
) {
  const part = source.parts[0]!
  const { assigned, removed } = assignWardrobeWeights(source, skeleton.body)
  const { rendererId, transformId } = part.rig
  const binding = assigned.get(rendererId)
  if (
    !binding ||
    binding.rootBone !== skeleton.rootBone ||
    binding.bones.some((index) => index < 0) ||
    new Set(binding.bones).size !== binding.bones.length ||
    part.rig.bones.some((id) => id === null || !removed.has(id))
  )
    throw new Error('Incomplete Maker body tongue assignment')
  const node = source.hierarchy.nodes.get(transformId)!
  const materials = source.materials.get(rendererId)
  return bindMakerMouthPart(
    checkedFacialPart({ part, node, materials, geometry: binding.skin() }, 'o_tang', 1, 'active'),
  )
}
