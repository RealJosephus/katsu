import type { HeadChoice } from '../formats/kk/appearance'
import type { ByteSource } from '../io/source'
import { openSerializedBundle, resolveBundleObject } from '../assets/bundleObject'
import { readMakerShapeProfile } from '../assets/makerCurves'
import { resolveFace } from '../assets/makerFace'
import { readMakerScripts } from '../assets/makerScripts'
import { readObjectFields } from '../assets/objectFields'
import type { UnityDecoder } from '../assets/unity'
import { readLinkedSkinPrefab } from './unity'
import { readMakerHeadMaterials, type HeadMaterialInputs } from './makerHeadMaterials'

export type MakerHeadSelection = Pick<HeadChoice, 'id' | 'shape' | 'prefab'>

const profiles = new Map<number, { distribution: string; suffix: string; tracks: 89 | 94 | 95 }>([
  [0, { distribution: '00', suffix: '00', tracks: 89 }],
  [200, { distribution: '50', suffix: '02', tracks: 94 }],
  [201, { distribution: '50', suffix: '03', tracks: 95 }],
])

/** Read the selected prefab and its own control data together. Two heads
 * and their collision prefabs can share one serialized file. */
export async function readMakerHeadRig(
  source: ByteSource,
  masks: ByteSource,
  selection: MakerHeadSelection,
  decode: UnityDecoder,
  signal?: AbortSignal,
  inputs?: HeadMaterialInputs,
) {
  signal?.throwIfAborted()
  const { id, prefab, shape } = selection
  const profile = profiles.get(id)
  if (
    !profile ||
    prefab.archive !== 'chara/bo_head_' + profile.distribution + '.unity3d' ||
    prefab.name !== 'p_cf_head_' + profile.suffix ||
    shape !== 'cf_anmShapeHead_' + profile.suffix
  )
    throw new Error('Unsupported Maker head selection')
  const axes = await readMakerScripts(masks, ['cf_customhead'], decode, signal)
  const bundle = await openSerializedBundle(source, decode, signal)
  const { stream, file } = bundle
  try {
    const root = await resolveBundleObject(stream, file, prefab.name, 1, signal)
    const animation = await resolveBundleObject(stream, file, shape, 49, signal)
    const { hierarchy, parts } = await readLinkedSkinPrefab(stream, file, root.pathId, signal)
    if (hierarchy.nodes.get(hierarchy.roots[0]!)?.name !== prefab.name)
      throw new Error('Mismatched Maker head root')
    if (file.objects.get(animation.pathId)!.range.length > 8 * 1024 * 1024)
      throw new RangeError('Oversized Maker head animation')
    const script = await readObjectFields(stream, file, animation.pathId, signal)
    if (script.links.name !== shape) throw new Error('Mismatched Maker head animation')
    const curves = readMakerShapeProfile(
      'head',
      script.binaryString('m_Script'),
      axes.get('cf_customhead')!,
      profile.tracks,
    )
    const required = new Set(curves.bindings.map((b) => b.name))
    const joints = new Map<string, bigint>()
    // Only this branch is replaced by the character's existing bones.
    // Renderer transforms remain attached to the selected prefab.
    const skeleton = new Map<string, bigint>()
    const bones = new Set<bigint>()
    for (const node of hierarchy.nodes.values()) {
      if (node.name === 'cf_J_N_FaceRoot') {
        if (node.parent !== hierarchy.roots[0]) throw new Error('Invalid Maker face skeleton')
      } else if (node.parent === null || !bones.has(node.parent)) continue
      if (skeleton.has(node.name)) throw new Error('Ambiguous Maker head transform: ' + node.name)
      skeleton.set(node.name, node.id)
      bones.add(node.id)
      if (required.has(node.name)) joints.set(node.name, node.id)
    }
    if (joints.size !== required.size) throw new Error('Missing Maker head transform')
    const renderers = new Set<bigint>()
    for (const part of parts) {
      if (part.kind !== 'skinned') throw new Error('Unsupported Maker head renderer')
      const { transformId, rootBone, bones: slots } = part.rig
      if (
        renderers.has(transformId) ||
        bones.has(transformId) ||
        rootBone === null ||
        !bones.has(rootBone) ||
        slots.some((id) => id === null || !bones.has(id))
      )
        throw new Error('Invalid Maker head skin binding')
      renderers.add(transformId)
    }
    const meshes = new Map(parts.map(({ rig, mesh }) => [rig.rendererId, mesh]))
    const face = await resolveFace(stream, file, signal, { hierarchy, meshes })
    const materials =
      inputs && (await readMakerHeadMaterials(bundle, parts, inputs, decode, signal))
    return { id, root, animation, hierarchy, parts, skeleton, joints, curves, face, materials }
  } finally {
    stream.clearCache()
  }
}
