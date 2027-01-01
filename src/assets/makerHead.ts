import type { HeadChoice } from '../formats/kk/appearance'
import type { ByteSource } from '../io/source'
import { resolveBundleObject } from './bundleObject'
import { readControllerArchive } from './makerController'
import { readMakerShapeProfile } from './makerCurves'
import { resolveFace } from './makerFace'
import { readMakerScripts } from './makerScripts'
import { readObjectFields } from './objectFields'
import { createRigReader } from './rig'
import type { UnityDecoder } from './unity'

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
  return readControllerArchive(
    source,
    decode,
    async (stream, file) => {
      const root = await resolveBundleObject(stream, file, prefab.name, 1, signal)
      const animation = await resolveBundleObject(stream, file, shape, 49, signal)
      const hierarchy = await createRigReader(stream, file).prefab(root.pathId, signal)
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
      for (const node of hierarchy.nodes.values()) {
        if (!required.has(node.name)) continue
        if (joints.has(node.name)) throw new Error('Ambiguous Maker head transform: ' + node.name)
        joints.set(node.name, node.id)
      }
      if (joints.size !== required.size) throw new Error('Missing Maker head transform')
      const face = await resolveFace(stream, file, signal, hierarchy)
      return { id, root, animation, hierarchy, joints, curves, face }
    },
    signal,
  )
}
