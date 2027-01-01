import type { MakerSkinSource, MakerSkinMap, SkinOverlay } from './makerSkinBase'
import type { MakerLineSettings } from './makerEyeLight'
import type { MakerSurfaceLighting } from './makerSurface'
import type { MakerTexture } from '../assets/makerTextures'

/** The two images belong to one choice. Null clears both material slots. */
export interface MakerSkinDetail {
  readonly normal: MakerTexture
  readonly line: MakerTexture
}

export interface MakerSkinSettings extends MakerLineSettings {
  readonly faceNormal: number
  readonly faceShadow: number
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
export interface MakerSkinMaterial extends MakerSkinAttributes, MakerSurfaceLighting {
  /** Live composite. Omit only when the surface supplies a baked image. */
  readonly base?: MakerSkinSource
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
  readonly detailNormal?: MakerSkinMap
  readonly normalMask?: MakerSkinMap
  readonly detailScale: number
  readonly lineStrength: number
}

export type MakerSkinResponse = Pick<
  MakerSkinMaterial,
  'specularPower' | 'detailScale' | 'lineStrength'
>
