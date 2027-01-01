import type { MakerTextureMap } from '../assets/makerTextures'
import type { Point } from './camera'

/** Resolved main_item material. Teeth and both tongue slots use this
 * program, with independent renderer visibility and shadow flags. */
export interface MakerItemMaterial {
  readonly castShadows: boolean
  readonly receiveShadows: boolean
  readonly second: Point
  readonly third: Point
  readonly shadow: Point
  readonly colors?: MakerTextureMap
  readonly normal?: MakerTextureMap
  readonly detail?: MakerTextureMap
  readonly line?: MakerTextureMap
  readonly alternateRamp?: MakerTextureMap
  /** Pivot UV, angular speed and multiplier. Only the blue line channel rotates. */
  readonly clock: readonly [number, number, number, number]
  readonly lineScale: number
  readonly specularHeight: number
  readonly specularPower: number
  readonly directSpecular: number
  readonly rimPower: number
  readonly rimIntensity: number
  readonly shadowExtend: number
  readonly alternateExtend: number
  readonly alternateWeight: number
  /** Blend from the line mask to the detail mask for ink and ramp selection. */
  readonly detailInk: number
  readonly detailRamp: number
}

export function rotatingLine(item: MakerItemMaterial) {
  return !!item.line && item.clock[2] !== 0 && item.clock[3] !== 0
}
