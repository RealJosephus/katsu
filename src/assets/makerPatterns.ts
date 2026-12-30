import type { ByteSource } from '../io/source'
import { browPatterns, eyePatterns, mouthPatterns } from '../formats/kk/patterns'
import { readEyePatterns, type EyePattern } from '../formats/kk/eyePatterns'
import { readMakerScripts } from './makerScripts'
import type { ObjectFields } from './objectFields'
import { readMakerMenus } from './makerMenus'
import type { UnityDecoder } from './unity'

interface MenuItem {
  readonly id: number
  readonly label: string
}

export interface MakerPatternCatalog {
  readonly brows: readonly MenuItem[]
  readonly eyes: readonly (MenuItem & EyePattern)[]
  readonly mouth: readonly MenuItem[]
}

const menus = {
  cus_eb_ptn: browPatterns.length,
  cus_e_ptn: eyePatterns.length,
  cus_m_ptn: mouthPatterns.length,
} as const

function readRows(data: ObjectFields, count: number) {
  if (data.count('list') !== count) throw new Error('Unsupported Maker pattern list length')
  const seen = new Set<number>()
  return Array.from({ length: count }, (_, i) => {
    const row = 'list[' + i + '].list'
    if (data.count(row) !== 2) throw new Error('Invalid Maker pattern row')
    const key = data.text(row + '[0]'),
      label = data.text(row + '[1]'),
      id = Number(key)
    if (
      !Number.isInteger(id) ||
      String(id) !== key ||
      id < 0 ||
      id >= count ||
      seen.has(id) ||
      !label ||
      label.includes('\0')
    )
      throw new Error('Invalid or duplicate Maker pattern ID')
    seen.add(id)
    return { id, label }
  })
}

/** Read the Maker ExcelData rows in their original order, then resolve the
 * visible eye choices through the separate character list by numeric ID. */
export async function readMakerPatterns(
  source: ByteSource,
  characters: ByteSource,
  decode: UnityDecoder,
  signal?: AbortSignal,
): Promise<MakerPatternCatalog> {
  const found = await readMakerMenus(source, Object.keys(menus), decode, signal)
  const rows = (key: keyof typeof menus) => readRows(found.get(key)!, menus[key])
  const brows = rows('cus_eb_ptn'),
    eyes = rows('cus_e_ptn'),
    mouth = rows('cus_m_ptn')
  const scripts = await readMakerScripts(characters, ['cha_eyeset_00'], decode, signal)
  const lookup = readEyePatterns(scripts.get('cha_eyeset_00')!)
  return { brows, mouth, eyes: eyes.map(({ id, label }) => ({ ...lookup.get(id)!, label })) }
}
