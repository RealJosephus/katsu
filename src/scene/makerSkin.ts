import type { MakerSkinSource, MakerSkinMap, SkinOverlay } from './makerSkinBase'
import type { makerAnisotropy } from './makerEyeLight'

type Vector = readonly [number, number, number, number]
export interface MakerSkinSettings {
  readonly lineWidth: number
  readonly line: Vector
  readonly faceNormal: number
  readonly faceShadow: number
  readonly quality: Parameters<typeof makerAnisotropy>[1]
}

export interface MakerSkinAttributes {
  readonly uv2: Float32Array
  readonly uv3: Float32Array
  readonly uv4?: Float32Array
  /** RGBA8 in vertex order. Red and blue modulate the first two UV sets. */
  readonly colors?: Uint8Array
}

/** Face and body share the lighting model. The primary map and cutout
 * are bound together so depth and forward rendering cannot diverge. */
export interface MakerSkinMaterial extends MakerSkinAttributes {
  /** Live composite. Omit only when the surface supplies a baked image. */
  readonly base?: MakerSkinSource
  readonly receiveShadows: boolean
  readonly overlays: readonly [
    SkinOverlay | undefined,
    SkinOverlay | undefined,
    SkinOverlay | undefined,
  ]
  /** Only the face's third overlay follows the special eye switch. */
  readonly eyeMakeup: boolean
  readonly firstSize: number
  readonly resizeFirst: number
  readonly firstMask: number
  readonly firstGloss: number
  readonly detail?: MakerSkinMap
  readonly normal?: MakerSkinMap
  readonly detailNormal?: MakerSkinMap
  readonly normalMask?: MakerSkinMap
  readonly line?: MakerSkinMap
  readonly detailScale: number
  readonly shadowExtend: number
  readonly lineStrength: number
  readonly specular: Vector
  readonly specularHeight: number
  readonly specularPower: number
  readonly nailPower: number
  readonly directSpecular: number
  readonly rimPower: number
  readonly rimIntensity: number
  readonly liquid?: {
    readonly color: MakerSkinMap
    readonly normal: MakerSkinMap
    readonly regions: MakerSkinMap
    /** Offset XY followed by scale ZW, before the two texture transforms. */
    readonly tiling: Vector
    /** Front upper/lower, back upper/lower, face. */
    readonly amounts: readonly [number, number, number, number, number]
  }
}
