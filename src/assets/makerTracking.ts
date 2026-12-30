import { lookLabels, lookSetting, type LookPart } from '../formats/kk/tracking'
import type { ByteSource } from '../io/source'
import { readMakerMenus } from './makerMenus'
import type { ObjectFields } from './objectFields'
import type { UnityDecoder } from './unity'

export type MakerTrackingMenus = Awaited<ReturnType<typeof readMakerTracking>>

function trackingMenu(table: ObjectFields, part: LookPart) {
  const count = lookLabels[part].length
  if (table.count('list') !== count + 1 || table.count('list[0].list') !== 0)
    throw new Error('Unsupported Maker tracking table: ' + part)
  const seen = new Set<number>()
  return Array.from({ length: count }, (_, index) => {
    const row = 'list[' + (index + 1) + '].list'
    if (table.count(row) !== 5) throw new Error('Invalid Maker tracking row')
    const text = (i: number) => table.text(row + '[' + i + ']')
    const key = text(0),
      id = Number(key),
      label = text(1)
    if (String(id) !== key || seen.has(id) || !label || label.includes('\0'))
      throw new Error('Invalid or duplicate Maker tracking ID')
    seen.add(id)
    const { pattern, target } = lookSetting(part, id)
    const adjustable = target !== 0
    // Do not reinterpret a modified menu as a different card selection.
    if (
      text(2) !== String(pattern) ||
      text(3) !== String(target) ||
      text(4) !== String(Number(adjustable))
    )
      throw new Error('Mismatched Maker tracking command: ' + part + ' ' + id)
    return { id, label, pattern, target, adjustable }
  })
}

/** Both tables have an empty first row. Keep the remaining display order,
 * including the extra animation mode in the head menu. */
export async function readMakerTracking(
  source: ByteSource,
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const found = await readMakerMenus(source, ['cus_eyeslook', 'cus_necklook'], decode, signal)
  return {
    eyes: trackingMenu(found.get('cus_eyeslook')!, 'eyes'),
    neck: trackingMenu(found.get('cus_necklook')!, 'neck'),
  }
}
