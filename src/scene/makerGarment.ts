import type { MakerTextureMap } from '../assets/makerTextures'
import type { Point } from './camera'
import type { MakerSurfaceLighting } from './makerSurface'

/** Resolved opaque clothing material. The primary map already contains
 * the clothing dyes. The separate cutout stays with the base surface. */
export interface MakerGarmentMaterial extends MakerSurfaceLighting {
  readonly shadow: Point
  readonly alternateRamp?: MakerTextureMap
  readonly alternateExtend: number
  readonly detailInk: number
  readonly detailRamp: number
}
