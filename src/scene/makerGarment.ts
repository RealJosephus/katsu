import type { MakerTextureMap } from '../assets/makerTextures'
import type { Point } from './camera'
import type { MakerGarmentSource } from './makerGarmentBase'
import type { MakerSurfaceLighting } from './makerSurface'

/** The separate cutout stays with the base surface. */
export interface MakerGarmentMaterial extends MakerSurfaceLighting {
  /** Supply either a repaintable source here or a finished surface albedo. */
  readonly base?: MakerGarmentSource
  readonly shadow: Point
  readonly alternateRamp?: MakerTextureMap
  readonly alternateExtend: number
  readonly detailInk: number
  readonly detailRamp: number
}
