import type { MakerTexture } from '../assets/makerTextures'
import type { BodyAppearance } from '../formats/kk/bodyAppearance'
import type { BodyPaintLayout } from '../formats/kk/bodyLayers'
import type { SkinColorKey } from '../formats/kk/skinColors'
import { linearHeadColor } from './makerHeadSurface'
import { makerLerp as lerp } from './makerMath'
import type { MakerBodyBase } from './makerSkinBase'
import type { bodyTemplate } from './makerSkinTemplate'

type Vector = MakerBodyBase['primary']

export interface BodyLayers {
  readonly body: BodyAppearance
  readonly layouts: readonly [BodyPaintLayout, BodyPaintLayout]
  readonly textures: {
    readonly paints: readonly [MakerTexture | null, MakerTexture | null]
    readonly tan: MakerTexture | null
    readonly nipple: MakerTexture
    readonly underhair: MakerTexture | null
  }
}

/** The layout row sets the ranges for each paint independently. Rotation
 * increases from -1 to +1 on the body, opposite to the face control. */
export function bodyPaintPlacement(layout: BodyPaintLayout, [x, y, z, w]: Vector): Vector {
  const [cx, cy, size] = layout.center
  const [dx, dy, range] = layout.radius
  return [
    lerp(cx + dx, cx - dx, x),
    lerp(cy + dy, cy - dy, y),
    lerp(-1, 1, z),
    lerp(size - range, size + range, w),
  ]
}

export function makerBodySource(
  template: ReturnType<typeof bodyTemplate>,
  base: { readonly sex: number; readonly main: MakerTexture; readonly mask: MakerTexture },
  { body, layouts, textures }: BodyLayers,
  colors: Readonly<Record<SkinColorKey, Vector>>,
): MakerBodyBase {
  if (base.sex !== body.sex || base.main.srgb || base.mask.srgb || !template.paintMask.image.srgb)
    throw new Error('Mismatched Maker body base')
  const { tan } = textures
  if ((body.sunburnId === 0) !== (tan === null) || tan?.srgb)
    throw new Error('Mismatched Maker tan image')
  function paint(i: 0 | 1) {
    const image = textures.paints[i]
    if (
      layouts[i].id !== body.paintLayoutId[i] ||
      (body.paintId[i] === 0) !== (image === null) ||
      (image && !image.srgb)
    )
      throw new Error('Mismatched Maker body paint')
    if (!image) return
    return {
      image,
      scaleOffset: template.paints[i],
      placement: bodyPaintPlacement(layouts[i], body.paintLayout[i]),
      color: linearHeadColor(body.paintColor[i]),
    }
  }
  return {
    kind: 'body',
    size: 2048,
    main: { image: base.main, scaleOffset: template.main },
    mask: { image: base.mask, scaleOffset: template.mask },
    paintMask: template.paintMask,
    primary: colors.skinMainColor,
    secondary: colors.skinSubColor,
    tanColor: colors.sunburnColor,
    nailColor: colors.nailColor,
    paints: [paint(0), paint(1)],
    ...(tan && { tan: { image: tan, scaleOffset: template.tan } }),
  }
}
