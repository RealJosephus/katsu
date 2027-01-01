import type { MakerTexture } from '../assets/makerTextures'
import type { readFaceAppearance } from '../formats/kk/facePreset'
import type { faceTemplate } from './makerFaceTemplate'
import { linearHeadColor } from './makerHeadSurface'
import { makerLerp as lerp } from './makerMath'
import type { MakerFaceBase } from './makerSkinBase'

type Face = ReturnType<typeof readFaceAppearance>
type Tint = MakerFaceBase['primary']
type Layer = MakerTexture | null

export interface FaceLayers {
  readonly makeup: Face['markings'] &
    Pick<
      Face['baseMakeup'],
      'cheekId' | 'cheekColor' | 'paintId' | 'paintColor' | 'paintLayout'
    > & { readonly headId: number }
  readonly textures: {
    readonly cheek: Layer
    readonly lipLine: Layer
    readonly mole: Layer
    readonly paints: readonly [Layer, Layer]
  }
}

function layer(id: number, image: Layer, tint: Tint) {
  if ((id === 0) !== (image === null)) throw new Error('Mismatched Maker face image')
  if (image) return { image, color: linearHeadColor(tint) }
}

/** Rebuild the live face from the selected head and active makeup. Skin
 * colors already include workspace previews and are in linear space. */
export function makerFaceSource(
  template: ReturnType<typeof faceTemplate>,
  head: { readonly id: number; readonly main: MakerTexture; readonly mask: MakerTexture },
  { makeup, textures }: FaceLayers,
  {
    skinMainColor: primary,
    skinSubColor: secondary,
  }: { readonly skinMainColor: Tint; readonly skinSubColor: Tint },
): MakerFaceBase {
  if (head.id !== makeup.headId) throw new Error('Mismatched Maker face base')
  function paint(i: 0 | 1) {
    const source = layer(makeup.paintId[i], textures.paints[i], makeup.paintColor[i])
    if (!source) return
    const [x, y, z, w] = makeup.paintLayout[i]
    return {
      ...source,
      scaleOffset: template.paints[i],
      placement: [
        lerp(0.25, -0.25, x),
        lerp(0.3, -0.3, y),
        lerp(1, -1, z),
        lerp(-8, 0.7, w),
      ] as const,
    }
  }
  const cheek = layer(makeup.cheekId, textures.cheek, makeup.cheekColor)
  const lip = layer(makeup.lipLineId, textures.lipLine, makeup.lipLineColor)
  const mole = layer(makeup.moleId, textures.mole, makeup.moleColor)
  const [x, y, , w] = makeup.moleLayout
  return {
    kind: 'face',
    size: 1024,
    main: { image: head.main, scaleOffset: template.main },
    mask: { image: head.mask, scaleOffset: template.mask },
    paintMask: template.paintMask,
    primary,
    secondary,
    paints: [paint(0), paint(1)],
    ...(cheek && { cheek: { ...cheek, ...template.cheek } }),
    ...(lip && { lip: { ...lip, ...template.lipLine } }),
    ...(mole && {
      mole: {
        ...mole,
        scaleOffset: template.mole,
        offset: [lerp(0.25, -0.25, x), lerp(0.3, -0.3, y)],
        size: lerp(0, 0.7, w),
      },
    }),
  }
}
