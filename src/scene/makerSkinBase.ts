import type { MakerTextureMap } from '../assets/makerTextures'

type Vector = readonly [number, number, number, number]

export type MakerSkinMap = MakerTextureMap

export interface SkinOverlay extends MakerSkinMap {
  /** Linear RGB and opacity. */
  readonly color: Vector
}

export interface MakerPaint extends SkinOverlay {
  /** Resolved offsets, clockwise turns and size control, before map ST. */
  readonly placement: Vector
}

interface SkinSource {
  /** Side length of the square render target, independent of source maps. */
  readonly size: number
  readonly main: MakerSkinMap
  readonly mask?: MakerSkinMap
  readonly paintMask?: MakerSkinMap
  readonly primary: Vector
  readonly secondary: Vector
  readonly paints: readonly [MakerPaint | undefined, MakerPaint | undefined]
}

interface FaceLayer extends SkinOverlay {
  /** Offset XY followed by the two independent size controls. */
  readonly adjustment: Vector
}

export interface MakerFaceBase extends SkinSource {
  readonly kind: 'face'
  readonly cheek?: FaceLayer
  /** Lip line only. Lipstick is a separate overlay in the lighting pass. */
  readonly lip?: FaceLayer
  /** The mole has no rotation. */
  readonly mole?: SkinOverlay & {
    readonly offset: readonly [number, number]
    readonly size: number
  }
}

export interface MakerBodyBase extends SkinSource {
  readonly kind: 'body'
  readonly tan?: MakerSkinMap
  readonly tanColor: Vector
  readonly nailColor: Vector
}

/** All colors are linear. The target stores sRGB, with opaque alpha. */
export type MakerSkinSource = MakerFaceBase | MakerBodyBase
