import type { MakerTexture } from '../assets/makerTextures'
import type { FaceFeatures } from '../formats/kk/facePreset'
import type { MakerMesh } from '../gpu/maker'
import { makerAnisotropy, type MakerLineSettings } from './makerEyeLight'
import { headPart, headProperties, linearHeadColor, type MountedHead } from './makerHeadSurface'
import { makerIrisSource, type IrisImages } from './makerIrisBase'
import { makerIrisRotations, type PupilTransforms } from './makerPupils'

interface IrisLayers {
  readonly features: Pick<FaceFeatures, 'headId' | 'pupil' | 'hlUpColor' | 'hlDownColor'>
  readonly iris: {
    readonly left: IrisImages
    readonly right: IrisImages
    readonly upper: MakerTexture
    readonly lower: MakerTexture
  }
}

/** Mount the original iris skins. Each side owns a separate painted
 * texture, even when both card selections refer to the same image. */
export function bindMakerIrises(
  head: MountedHead,
  { features, iris }: IrisLayers,
  tilt: number,
  pupils: readonly [PupilTransforms, PupilTransforms],
  quality: MakerLineSettings['quality'],
) {
  if (features.headId !== head.id) throw new Error('Mismatched Maker iris selection')
  const rotations = makerIrisRotations(tilt)
  const result = new Map<bigint, MakerMesh>()
  const maxAnisotropy = makerAnisotropy(1, quality)
  for (const image of [iris.upper, iris.lower]) {
    if (
      !image.srgb ||
      image.repeat ||
      (image.mipCount ?? 1) !== 1 ||
      makerAnisotropy(image.anisotropy ?? 1, quality) !== maxAnisotropy
    )
      throw new Error('Unsupported Maker iris highlight')
  }
  const upper = linearHeadColor(features.hlUpColor),
    lower = linearHeadColor(features.hlDownColor)
  for (const i of [0, 1] as const) {
    const name = i === 0 ? 'cf_Ohitomi_L02' : 'cf_Ohitomi_R02'
    const { id, geometry, materials, indices, shadows } = headPart(head, name, 1)
    const p = headProperties(materials[0]!, 'toon_eye_lod0')
    const expression = p.map('_expression')
    if (
      shadows.casting !== 0 ||
      !shadows.receive ||
      !geometry.basis ||
      expression.image ||
      p.scalar('_Cutoff') !== 0.5 ||
      p.scalar('_exppower') !== 0
    )
      throw new Error('Unsupported Maker iris material: ' + name)
    const source = makerIrisSource(i === 0 ? iris.left : iris.right, features.pupil[i])
    const transforms = pupils[i]
    result.set(id, {
      ...geometry,
      iris: {
        base: { source, quality },
        tangents: geometry.basis.tangents,
        rotation: rotations[i],
        expressionST: expression.scaleOffset,
        highlightStrength: p.scalar('_isHighLight'),
        upper: { map: iris.upper, color: upper, scaleOffset: transforms.upper },
        lower: { map: iris.lower, color: lower, scaleOffset: transforms.lower },
      },
      surfaces: [
        {
          indices,
          queue: p.queue,
          layer: 'iris',
          tint: [1, 1, 1, 1],
          shadowColor: p.rgb('_shadowcolor'),
          scaleOffset: transforms.base,
          maxAnisotropy,
        },
      ],
    })
  }
  return result
}
