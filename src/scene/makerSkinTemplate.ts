import { openSerializedBundle, resolveBundleObject } from '../assets/bundleObject'
import { readMaterialSet } from '../assets/material'
import { readMakerMipWindow, type ExpandMakerTexture } from '../assets/makerTextures'
import { readObjectFields } from '../assets/objectFields'
import type { UnityDecoder } from '../assets/unity'
import type { ByteSource } from '../io/source'
import { headProperties } from './makerHeadSurface'
import type { HeadMaterial } from './makerHeadMaterials'

function slots(entry: HeadMaterial, kind: 'body' | 'face') {
  const p = headProperties(entry, kind === 'face' ? 'create_head' : 'create_body')
  const { image, scaleOffset } = p.map('_paintmask')
  if (!image) throw new Error('Missing Maker ' + kind + ' paint mask')
  function vacant(key: string) {
    const map = p.map(key)
    if (map.image) throw new Error('Unexpected Maker ' + kind + ' template texture: ' + key)
    return map.scaleOffset
  }
  return { p, vacant, paintMask: { image, scaleOffset } }
}

/** The compositor material owns the shared paint mask and the placement of
 * the cheek and lip line. The selected head supplies the two base images. */
export function faceTemplate(entry: HeadMaterial) {
  const { p, vacant, paintMask } = slots(entry, 'face')
  return {
    paintMask,
    main: vacant('_MainTex'),
    mask: vacant('_ColorMask'),
    paints: [vacant('_Texture3'), vacant('_Texture7')] as const,
    cheek: { scaleOffset: vacant('_Texture4'), adjustment: p.vector('_tex4uv') },
    lipLine: { scaleOffset: vacant('_Texture5'), adjustment: p.vector('_tex5uv') },
    mole: vacant('_Texture6'),
  }
}

export function bodyTemplate(entry: HeadMaterial) {
  const { vacant, paintMask } = slots(entry, 'body')
  return {
    paintMask,
    main: vacant('_MainTex'),
    mask: vacant('_ColorMask'),
    paints: [vacant('_Texture3'), vacant('_Texture6')] as const,
    tan: vacant('_Texture4'),
  }
}

export async function readMakerSkinTemplate(
  kind: 'body' | 'face',
  source: ByteSource,
  decode: UnityDecoder,
  compressed: boolean,
  expand: ExpandMakerTexture,
  signal?: AbortSignal,
) {
  const { stream, file } = await openSerializedBundle(source, decode, signal)
  try {
    const name = 'cf_m_' + kind + '_create'
    const { pathId } = await resolveBundleObject(stream, file, name, 21, signal)
    const { materials, shaders } = await readMaterialSet(stream, file, [pathId], signal)
    const material = materials.get(pathId)!
    const shader = shaders.get(material.shader.pathId)
    if (material.name !== name || material.shader.kind !== 'local' || !shader)
      throw new Error('Unresolved Maker ' + kind + ' template')
    const slot = material.textures.findIndex((t) => t.name === '_paintmask')
    const image = material.textures[slot]?.value.texture
    if (image?.kind !== 'local' || image.classId !== 28)
      throw new Error('Invalid Maker ' + kind + ' paint mask')
    const fields = await readObjectFields(stream, file, image.pathId, signal, 'image data')
    const images: HeadMaterial['images'][number][] = material.textures.map(() => null)
    images[slot] = await readMakerMipWindow(stream, fields, 0, compressed, expand, signal)
    return { material, shader, images }
  } finally {
    stream.clearCache()
  }
}
