import type { ByteSource } from '../../io/source'
import { readSystemFlags } from './systemSettings'

export interface AccessorySettings {
  readonly loadHeadAccessory: boolean
  readonly loadAllAccessory: boolean
}

const defaults: AccessorySettings = { loadHeadAccessory: true, loadAllAccessory: false }

export async function readAccessorySettings(
  source: ByteSource,
  signal?: AbortSignal,
): Promise<AccessorySettings> {
  const flags = await readSystemFlags(source, ['loadHeadAccessory', 'loadAllAccessory'], signal)
  return {
    loadHeadAccessory: flags.get('loadHeadAccessory') ?? defaults.loadHeadAccessory,
    loadAllAccessory: flags.get('loadAllAccessory') ?? defaults.loadAllAccessory,
  }
}

/** KK first decides whether to instantiate an accessory at all. Surviving
 * accessories always request their original asset, including in low detail.
 * The Force High Poly patch runs later at the bundle loader. */
export function wardrobeModelName(
  category: number,
  columns: readonly string[],
  fields: readonly string[],
  asset: string,
  detail: 'high' | 'low' = 'high',
  settings: AccessorySettings = defaults,
  forceHighPoly = false,
) {
  function isOne(column: string) {
    // ListInfoBase overwrites repeated keys and uses Int32.TryParse.
    const raw = fields[columns.lastIndexOf(column)]
    return raw !== undefined && /^\+?0*1$/.test(raw.trim())
  }
  if (detail === 'low') {
    if (category >= 121 && category <= 130) {
      if (
        !settings.loadAllAccessory &&
        !(category === 123 && isOne('Kind')) &&
        !(category === 122 && (isOne('HideHair') || (settings.loadHeadAccessory && isOne('Kind'))))
      )
        return
    } else asset += '_low'
  }
  return forceHighPoly && asset.endsWith('_low') ? asset.slice(0, -4) : asset
}
