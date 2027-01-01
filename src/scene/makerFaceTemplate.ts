import { openSerializedBundle, resolveBundleObject } from '../assets/bundleObject'
import { readMaterialSet } from '../assets/material'
import { readMakerMipWindow, type ExpandMakerTexture } from '../assets/makerTextures'
import { readObjectFields } from '../assets/objectFields'
import type { UnityDecoder } from '../assets/unity'
import type { ByteSource } from '../io/source'
import { headProperties } from './makerHeadSurface'
import type { HeadMaterial } from './makerHeadMaterials'

/** The compositor material owns the shared paint mask and the placement of
 * the cheek and lip line. The selected head supplies the two base images. */
export function faceTemplate(entry: HeadMaterial) {
  const p = headProperties(entry, 'create_head')
  const { image, scaleOffset } = p.map('_paintmask')
  if (!image) throw new Error('Missing Maker face paint mask')
  function vacant(key: string) {
    const map = p.map(key)
    if (map.image) throw new Error('Unexpected Maker face template texture: ' + key)
    return map.scaleOffset
  }
  return {
    paintMask: { image, scaleOffset },
    main: vacant('_MainTex'),
    mask: vacant('_ColorMask'),
    paints: [vacant('_Texture3'), vacant('_Texture7')] as const,
    cheek: { scaleOffset: vacant('_Texture4'), adjustment: p.vector('_tex4uv') },
    lipLine: { scaleOffset: vacant('_Texture5'), adjustment: p.vector('_tex5uv') },
    mole: vacant('_Texture6'),
  }
}

export async function readMakerFaceTemplate(
  source: ByteSource,
  decode: UnityDecoder,
  compressed: boolean,
  expand: ExpandMakerTexture,
  signal?: AbortSignal,
) {
  const { stream, file } = await openSerializedBundle(source, decode, signal)
  try {
    const name = 'cf_m_face_create'
    const { pathId } = await resolveBundleObject(stream, file, name, 21, signal)
    const { materials, shaders } = await readMaterialSet(stream, file, [pathId], signal)
    const material = materials.get(pathId)!
    const shader = shaders.get(material.shader.pathId)
    if (material.name !== name || material.shader.kind !== 'local' || !shader)
      throw new Error('Unresolved Maker face template')
    const slot = material.textures.findIndex((t) => t.name === '_paintmask')
    const image = material.textures[slot]?.value.texture
    if (image?.kind !== 'local' || image.classId !== 28)
      throw new Error('Invalid Maker face paint mask')
    const fields = await readObjectFields(stream, file, image.pathId, signal, 'image data')
    const images: HeadMaterial['images'][number][] = material.textures.map(() => null)
    images[slot] = await readMakerMipWindow(stream, fields, 0, compressed, expand, signal)
    return faceTemplate({ material, shader, images })
  } finally {
    stream.clearCache()
  }
}
