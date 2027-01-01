import type { MakerTextureMap } from '../assets/makerTextures'

type Vector = readonly [number, number, number, number]

/** Shared lighting inputs. Each material family defines its own response. */
export interface MakerSurfaceLighting {
  readonly receiveShadows: boolean
  readonly detail?: MakerTextureMap
  readonly normal?: MakerTextureMap
  readonly line?: MakerTextureMap
  readonly shadowExtend: number
  readonly specular: Vector
  readonly specularHeight: number
  readonly specularPower: number
  readonly nailPower: number
  readonly directSpecular: number
  readonly rimPower: number
  readonly rimIntensity: number
  readonly liquid?: {
    readonly color: MakerTextureMap
    readonly normal: MakerTextureMap
    readonly regions: MakerTextureMap
    /** Offset XY followed by scale ZW, before the two texture transforms. */
    readonly tiling: Vector
    /** Front upper/lower, back upper/lower, face. */
    readonly amounts: readonly [number, number, number, number, number]
  }
}
