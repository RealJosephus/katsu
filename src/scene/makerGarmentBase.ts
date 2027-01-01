import type { MakerTextureMap } from '../assets/makerTextures'

type Color = readonly [number, number, number, number]

export interface MakerGarmentDye {
  /** Linear colors. Only the pattern color's alpha affects the dye. */
  readonly color: Color
  readonly patternColor: Color
  readonly pattern?: MakerTextureMap
  /** Independent U and V controls, before the pattern map transform. */
  readonly scale: readonly [number, number]
}

/** The color mask selects the three dye areas in red, green, blue order.
 * The separate visibility mask belongs to the final surface. */
export interface MakerGarmentSource {
  readonly kind: 'garment'
  readonly width: number
  readonly height: number
  readonly main: MakerTextureMap
  readonly mask?: MakerTextureMap
  readonly dyes: readonly [MakerGarmentDye, MakerGarmentDye, MakerGarmentDye]
}
