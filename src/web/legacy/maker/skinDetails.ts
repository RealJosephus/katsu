import { makerMipLayout, type MakerTexture } from '../../../assets/makerTextures'
import { bindSkinDetails } from '../../../document/makerSkinDetails'
import type { MakerSelection } from '../../../document/maker'
import type { Asset } from '../../../document/workspace'
import { skinDetailIds, type SkinPart } from '../../../formats/kk/skinDetails'
import type { MakerSkinDetail } from '../../../scene/makerSkin'

export interface SkinDetailOption {
  readonly id: number
  readonly label: string
  readonly thumbnail: MakerTexture
  readonly maps: MakerSkinDetail | null
}

export type MakerSkinDetails = Readonly<Record<SkinPart, ReadonlyMap<number, SkinDetailOption>>>

function checkImage(image: MakerTexture, thumbnail: boolean) {
  if (
    image?.srgb !== thumbnail ||
    (thumbnail && image.format !== 'rgba8') ||
    makerMipLayout(image.width, image.height, image.mipCount ?? 1, image.format).bytes !==
      image.pixels.byteLength
  )
    throw new Error('Invalid Maker skin detail image')
}

export function bindDetailOptions(
  asset: Asset,
  workspace: MakerSelection,
  options: MakerSkinDetails,
) {
  const { fields, select } = bindSkinDetails(asset)
  for (const part of ['face', 'body'] as const) {
    const ids = skinDetailIds[part]
    const rows = options[part]
    if (rows.size !== ids.length) throw new Error('Incomplete Maker skin details')
    for (const id of ids) {
      const row = rows.get(id)
      if (
        !row ||
        row.id !== id ||
        !row.label ||
        (row.maps === null) !== (part === 'face' && id === 0)
      )
        throw new Error('Invalid Maker skin detail option')
      checkImage(row.thumbnail, true)
      if (row.maps) {
        checkImage(row.maps.normal, false)
        checkImage(row.maps.line, false)
      }
    }
  }
  return {
    controls: { fields, options },
    select() {
      const current = select(workspace)
      function resolve(part: SkinPart) {
        const row = options[part].get(current[part])
        if (!row) throw new Error('Unresolved Maker skin detail: ' + part)
        return row.maps
      }
      return { face: resolve('face'), body: resolve('body') }
    },
  }
}

export type SkinDetailControls = ReturnType<typeof bindDetailOptions>['controls']
