import type { MakerTexture } from '../assets/makerTextures'
import type { FaceFeatures } from '../formats/kk/facePreset'
import type { MakerMesh, MakerSurface } from '../gpu/maker'
import type { MakerLineSettings } from './makerEyeLight'
import { headPart, headProperties, linearHeadColor, type MountedHead } from './makerHeadSurface'

export interface MakerScleraSource {
  readonly kind: 'sclera'
  readonly main: MakerTexture
  readonly primary: MakerSurface['tint']
  readonly secondary: MakerSurface['tint']
}

export function makerScleraSource(
  main: MakerTexture,
  features: Pick<FaceFeatures, 'whiteBaseColor' | 'whiteSubColor'>,
): MakerScleraSource {
  return {
    kind: 'sclera',
    main,
    primary: linearHeadColor(features.whiteBaseColor),
    secondary: linearHeadColor(features.whiteSubColor),
  }
}

/** Both renderers use one painted texture and material. Keep their geometry,
 * visibility and shadow caster switches separate. */
export function bindMakerSclera(
  head: MountedHead,
  {
    features,
    textures,
  }: {
    features: Pick<FaceFeatures, 'headId' | 'whiteBaseColor' | 'whiteSubColor'>
    textures: { sclera: MakerTexture }
  },
  quality: MakerLineSettings['quality'],
) {
  if (head.id !== features.headId) throw new Error('Mismatched Maker sclera selection')
  const left = headPart(head, 'cf_Ohitomi_L', 1)
  const right = headPart(head, 'cf_Ohitomi_R', 1)
  const material = left.materials[0]!
  if (material !== right.materials[0] || !left.shadows.receive || !right.shadows.receive)
    throw new Error('Incompatible Maker sclera pair')
  const p = headProperties(material, 'toon_eyew_lod0')
  const { scaleOffset } = p.map('_MainTex')
  const sclera = { base: makerScleraSource(textures.sclera, features), quality }
  const result = new Map<bigint, MakerMesh>()
  for (const { id, geometry, indices, shadows } of [left, right]) {
    const surface: MakerSurface = {
      indices,
      queue: p.queue,
      layer: 'sclera',
      tint: p.color('_Color'),
      shadowColor: p.rgb('_shadowcolor'),
      castEyeShadows: shadows.casting === 1,
      scaleOffset,
      sclera,
    }
    result.set(id, { ...geometry, surfaces: [surface] })
  }
  return result
}
