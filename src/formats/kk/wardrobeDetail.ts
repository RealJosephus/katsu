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

// ListInfoBase overwrites repeated keys and returns "0" for missing fields.
// Explicit empty cells still go through Int32.TryParse.
export function wardrobeInteger(
  columns: readonly string[],
  fields: readonly string[],
  key: string,
) {
  const raw = fields[columns.lastIndexOf(key)]?.trim() ?? '0'
  const value = Number(raw)
  return /^[+-]?\d+$/.test(raw) && value >= -0x80000000 && value <= 0x7fffffff ? value : -1
}

export function accessoryRegistration(columns: readonly string[], fields: readonly string[]) {
  const flag = wardrobeInteger(columns, fields, 'HideHair')
  return {
    parent: fields[columns.lastIndexOf('Parent')] ?? '0',
    // SetHideHairAccessory accepts any nonzero value. Only a literal
    // integer one also resets the two local movement transforms.
    hideHair: flag !== 0,
    resetMovement: flag === 1,
  }
}

/** KK's top and bra loaders request stock ID zero when the registered
 * model is incompatible. The saved ID and registration do not change. */
export function wardrobeDefault(
  category: number,
  columns: readonly string[],
  fields: readonly string[],
  sex: 0 | 1 | undefined,
) {
  if (sex === undefined || (category !== 105 && category !== 107)) return
  const value = wardrobeInteger(columns, fields, 'Sex')
  if ((sex === 0 && value === 3) || (sex === 1 && value === 2))
    return { slot: 0, path: 'abdata/chara/etc.unity3d', asset: 'p_dummy' } as const
}

/** ChangeAccessory uses the registered Parent, before any user-selected
 * attachment point. Only the literal "null" requests head reassignment. */
export function wardrobeWeightTarget(
  category: number,
  columns: readonly string[],
  fields: readonly string[],
) {
  if (category >= 121 && category <= 130)
    return fields[columns.lastIndexOf('Parent')] === 'null' ? 'head' : 'local'
  if (
    (category >= 105 && category <= 112) ||
    (category >= 200 && category <= 202) ||
    (category >= 210 && category <= 212)
  )
    return 'body'
  throw new Error('Expected a wardrobe model category')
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
  if (detail === 'low') {
    if (category >= 121 && category <= 130) {
      const kind = wardrobeInteger(columns, fields, 'Kind')
      const face = category === 123 && kind === 1
      const head =
        category === 122 &&
        (wardrobeInteger(columns, fields, 'HideHair') === 1 ||
          (settings.loadHeadAccessory && kind === 1))
      if (!settings.loadAllAccessory && !face && !head) return
    } else asset += '_low'
  }
  return forceHighPoly && asset.endsWith('_low') ? asset.slice(0, -4) : asset
}
