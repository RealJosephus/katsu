import type { MakerTexture } from '../assets/makerTextures'
import type { FaceFeatures } from '../formats/kk/facePreset'
import type { MakerMesh, MakerSurface } from '../gpu/maker'
import { makerAnisotropy, type MakerLineSettings } from './makerEyeLight'
import { headPart, headProperties, linearHeadColor, type MountedHead } from './makerHeadSurface'

interface FaceLines {
  readonly features: Pick<FaceFeatures, 'headId' | 'noseId' | 'eyebrowColor' | 'eyelineColor'>
  readonly textures: {
    readonly eyebrow: MakerTexture
    readonly upper: MakerTexture
    readonly shadow: MakerTexture
    readonly lower: MakerTexture
    readonly nose: MakerTexture | null
  }
}

/** Bind the original queues. The foreground switches can move the main
 * eye and brow layers independently of the upper line's second slot. */
export function bindMakerFaceLines(
  head: MountedHead,
  { features, textures }: FaceLines,
  skinMainColor: MakerSurface['tint'],
  quality: MakerLineSettings['quality'],
) {
  if (head.id !== features.headId || (features.noseId === 4) !== (textures.nose === null))
    throw new Error('Mismatched Maker face line selection')
  const result = new Map<bigint, MakerMesh>()
  const brow = linearHeadColor(features.eyebrowColor)
  const eye = linearHeadColor(features.eyelineColor)
  if (skinMainColor.some((v) => !Number.isFinite(Math.fround(v))))
    throw new Error('Invalid Maker skin tint')

  function line(
    name: string,
    layer: 'nose' | 'brow' | 'eyeline',
    image: MakerTexture | null,
    upper = false,
  ) {
    const nose = layer === 'nose'
    const { id, geometry, materials, indices, shadows } = headPart(head, name, upper ? 2 : 1)
    if (!nose && !shadows.receive) throw new Error('Unsupported Maker line shadows')
    const surfaces = materials.map((material, i): MakerSurface => {
      const p = headProperties(material, nose ? 'toon_nose_lod0' : 'toon_eyew_lod0')
      const main = p.map('_MainTex')
      const albedo = i === 0 ? image : textures.shadow
      if (
        p.scalar('_Cutoff') !== 0.5 ||
        (!albedo && (!nose || main.defaultTexture !== 'black')) ||
        (albedo && (!albedo.srgb || albedo.repeat))
      )
        throw new Error('Invalid Maker line texture: ' + name)
      const tint = nose
        ? p.color('_Color')
        : i === 1
          ? skinMainColor
          : layer === 'brow'
            ? brow
            : eye
      return {
        indices,
        queue: p.queue,
        layer: i === 1 ? 'eyelineShadow' : layer,
        scaleOffset: main.scaleOffset,
        tint,
        // The nose uses the fallback caster. It does not sample the line alpha.
        ...(nose
          ? { castSolidShadows: shadows.casting === 1 }
          : { shadowColor: p.rgb('_shadowcolor'), castEyeShadows: shadows.casting === 1 }),
        ...(albedo && { albedo, maxAnisotropy: makerAnisotropy(albedo.anisotropy ?? 1, quality) }),
      }
    })
    result.set(id, { ...geometry, surfaces })
  }
  line('cf_O_mayuge', 'brow', textures.eyebrow)
  line('cf_O_noseline', 'nose', textures.nose)
  line('cf_O_eyeline', 'eyeline', textures.upper, true)
  line('cf_O_eyeline_low', 'eyeline', textures.lower)
  return result
}
