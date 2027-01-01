import type { MakerTexture } from '../assets/makerTextures'
import type { Point } from './camera'
import type { MakerSkinSettings } from './makerSkin'
import { makerAnisotropy, type MakerEyeEnvironment } from './makerEyeLight'

type Vector = readonly [number, number, number, number]
export interface MakerHairMap {
  readonly image: MakerTexture
  readonly scaleOffset: Vector
}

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

export interface MakerHairSettings {
  readonly lineWidth: number
  readonly quality: Parameters<typeof makerAnisotropy>[1]
}

export interface MakerEnvironment extends MakerEyeEnvironment {
  readonly hair?: MakerHairSettings
  readonly skin?: MakerSkinSettings
}

/** Hair takes the hue of the global shadow before the signed brightness
 * adjustment. Saturation and brightness of the rim are independent of it. */
export function makerRimColor([r, g, b]: Vector): Point {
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
    return 0.33 * (1 + Math.min(1, Math.max(0, Math.abs(sector - 3) - 1)))
  }
  return [channel(0), channel(4), channel(2)]
}
