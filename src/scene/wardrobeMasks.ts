import type { MakerTexture } from '../assets/makerTextures'
import type { WardrobeMask } from '../formats/kk/wardrobeGarment'
import { makerAnisotropy } from './makerEyeLight'
import type { WardrobeLayer } from './wardrobeLayer'

type Layer = WardrobeLayer | null
const unit = [1, 1, 0, 0] as const
const doubled = [1, 2, 0, -1] as const

function mask(usage: WardrobeMask, supplier: Layer, scaleOffset: typeof unit | typeof doubled) {
  function map(image: MakerTexture, quality: Parameters<typeof makerAnisotropy>[1]) {
    return {
      image,
      scaleOffset,
      colorSpace: image.srgb ? ('srgb' as const) : ('linear' as const),
      maxAnisotropy: makerAnisotropy(image.anisotropy ?? 1, quality),
    }
  }
  return { usage, supplier, scaleOffset, map } as const
}

export type WardrobeMaskBinding = ReturnType<typeof mask>

/** Texture ownership and material ownership differ. The two references
 * for each garment select material zero of the first matching renderer. */
export function wardrobeMasks(garments: readonly Layer[], subparts: readonly Layer[]) {
  const top = garments[0]!
  const kind = top?.garment?.kind
  const bra = garments[2]!
  const inner = subparts[0]!
  const supplier = kind === 1 || kind === 2 ? inner : top
  const coat = kind === 2 ? subparts[1]! : null
  return {
    bodyMask: mask('bodyMask', supplier, unit),
    braMask: {
      ...mask('braMask', supplier, bra?.garment?.doubleBraMask ? doubled : unit),
      receiver: bra,
      renderers: [bra?.renderer('o_bra_a') ?? null, bra?.renderer('o_bra_b') ?? null] as const,
    },
    innerMask: {
      ...mask('innerMask', coat, unit),
      receiver: inner,
      renderers: [
        inner?.renderer('o_inner_a') ?? null,
        inner?.renderer('o_inner_b') ?? null,
      ] as const,
    },
  }
}
