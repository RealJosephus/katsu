import type { MakerTextureMap } from '../assets/makerTextures'
import type { Point } from './camera'
import type { MakerLineSettings } from './makerEyeLight'

/** Linear material colors. Only the fourth color controls opacity. */
export interface MakerGlass {
  readonly fourth: readonly [number, number, number, number]
  readonly shadow: Point
  readonly inverse: number
  readonly sort: number
  readonly rimPower: number
  readonly ramp: MakerTextureMap
  readonly normal?: MakerTextureMap
  readonly quality: MakerLineSettings['quality']
}
