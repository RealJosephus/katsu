import type { MakerTextureMap } from '../assets/makerTextures'
import type { Point } from './camera'
import type { MakerSkinSettings } from './makerSkin'
import type { MakerLineSettings, MakerEyeEnvironment } from './makerEyeLight'

type Vector = readonly [number, number, number, number]
export type MakerHairMap = MakerTextureMap

export interface MakerHair {
  readonly castShadows: boolean
  readonly receiveShadows: boolean
  readonly glossUV: Float32Array
  readonly second: Point
  readonly third: Point
  readonly shadow: Point
  readonly line: Point
  readonly glossHeight: number
  readonly rimPower: number
  readonly rimIntensity: number
  readonly shadowExtend: number
  readonly colors: MakerHairMap
  readonly detail: MakerHairMap
  readonly gloss: MakerHairMap
  readonly alpha?: MakerHairMap
  readonly normal?: MakerHairMap
  readonly viewRamp?: MakerHairMap
}

export type MakerHairSettings = Pick<MakerLineSettings, 'lineWidth' | 'quality'>

export interface MakerEnvironment extends MakerEyeEnvironment {
  /** Linear flat sky lighting for glass, separate from the toon shadow controls. */
  readonly ambientLight?: Point
  /** Emblems read a separate global with a signed adjustment.
   * The original Maker leaves all four components at zero. */
  readonly emblemShadow?: Vector
  readonly hair?: MakerHairSettings
  readonly skin?: MakerSkinSettings
  readonly item?: MakerLineSettings
  readonly garment?: MakerLineSettings
}

/** Hair and items take the hue of the global shadow before the signed brightness
 * adjustment. Saturation and brightness of the rim are independent of it. */
export function makerRimColor([r, g, b]: Vector, material: 'hair' | 'item' = 'hair'): Point {
  const high = Math.max(r, g, b)
  const span = high - Math.min(r, g, b)
  const hue =
    span === 0
      ? 0
      : high === r
        ? (g - b) / span
        : high === g
          ? 2 + (b - r) / span
          : 4 + (r - g) / span
  function channel(shift: number) {
    const sector = (hue + shift + 6) % 6
    const value = Math.min(1, Math.max(0, Math.abs(sector - 3) - 1))
    return material === 'hair' ? 0.33 * (1 + value) : 0.3 + 0.4 * value
  }
  return [channel(0), channel(4), channel(2)]
}
