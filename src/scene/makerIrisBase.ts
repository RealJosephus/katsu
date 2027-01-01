import type { MakerTexture } from '../assets/makerTextures'
import type { FaceFeatures } from '../formats/kk/facePreset'
import { linearHeadColor } from './makerHeadSurface'

export interface IrisImages {
  readonly main: MakerTexture
  readonly gradient: MakerTexture
}

/** Only placement uses clamped interpolation. Preserve the actual blend
 * strength and both input colors, including the base opacity. */
export function makerIrisSource(
  { main, gradient }: IrisImages,
  { baseColor, subColor, gradScale, gradOffsetY, gradBlend }: FaceFeatures['pupil'][number],
) {
  if (![gradScale, gradOffsetY, gradBlend].every((v) => Number.isFinite(Math.fround(v))))
    throw new RangeError('Invalid Maker iris gradient')
  const unit = (v: number) => Math.max(0, Math.min(1, Math.fround(v)))
  return {
    kind: 'iris',
    main,
    gradient,
    primary: linearHeadColor(baseColor),
    secondary: linearHeadColor(subColor),
    offset: Math.fround(unit(gradOffsetY) - 0.5),
    scale: Math.fround(2 * unit(gradScale) - 1),
    blend: Math.fround(gradBlend),
  } as const
}

export type MakerIrisSource = ReturnType<typeof makerIrisSource>
