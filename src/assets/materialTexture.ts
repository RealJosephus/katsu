import { assertOrigin, type ByteSource, type Span } from '../io/source'
import { openSerializedBundle } from './bundleObject'
import { readMakerMipWindow, type ExpandMakerTexture } from './makerTextures'
import type { UnityMaterial } from './material'
import { readObjectFields } from './objectFields'
import type { UnityDecoder } from './unity'

export interface MaterialTextureRef {
  readonly materialId: bigint
  readonly range: Span
  readonly slot: number
  readonly name: string
  readonly textureId: bigint
  readonly target: Span
}

/** Keep duplicate property names distinct by their original saved slot. */
export function materialTextureRef(material: UnityMaterial, slot: number): MaterialTextureRef {
  const entry = material.textures[slot]
  if (!Number.isSafeInteger(slot) || !entry) throw new RangeError('Invalid material texture slot')
  const { texture } = entry.value
  if (texture.kind !== 'local' || texture.classId !== 28 || !texture.target)
    throw new Error('Expected local Texture2D at material slot ' + slot + ' (' + texture.kind + ')')
  return {
    materialId: material.pathId,
    range: material.range,
    slot,
    name: entry.name,
    textureId: texture.pathId,
    target: texture.target,
  }
}

function checkRecord(actual: Span, expected: Span) {
  assertOrigin(actual, expected)
  if (actual.offset !== expected.offset || actual.length !== expected.length)
    throw new Error('Material texture range changed')
}

/** Recheck both objects and the exact link in the current serialized file
 * before accessing any image data, including on a later mip request. */
export async function readMaterialTexture(
  source: ByteSource,
  selection: MaterialTextureRef,
  firstLevel: number,
  compressed: boolean,
  decode: UnityDecoder,
  expand: ExpandMakerTexture,
  signal?: AbortSignal,
) {
  const { stream, file } = await openSerializedBundle(source, decode, signal)
  try {
    const { materialId, range, slot, name, textureId, target } = selection
    const material = file.objects.get(materialId)
    const texture = file.objects.get(textureId)
    if (material?.classId !== 21 || texture?.classId !== 28)
      throw new Error('Expected a material and a local Texture2D')
    checkRecord(material.range, range)
    checkRecord(texture.range, target)
    const object = await readObjectFields(stream, file, materialId, signal)
    const table = 'm_SavedProperties.m_TexEnvs'
    if (!Number.isSafeInteger(slot) || slot < 0 || slot >= object.count(table))
      throw new RangeError('Invalid material texture slot')
    const field = table + '[' + slot + ']'
    const pointers = object.links.pointers.filter((p) => p.field === field + '.second.m_Texture')
    const pointer = pointers[0]
    if (
      object.text(field + '.first') !== name ||
      pointers.length !== 1 ||
      pointer?.type !== 'PPtr<Texture>' ||
      pointer.kind !== 'local' ||
      pointer.pathId !== textureId
    )
      throw new Error('Material texture binding changed')
    const fields = await readObjectFields(stream, file, textureId, signal, 'image data')
    return await readMakerMipWindow(stream, fields, firstLevel, compressed, expand, signal)
  } finally {
    stream.clearCache()
  }
}
