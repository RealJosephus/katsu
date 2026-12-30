import type { ByteSource } from '../io/source'
import { browPatterns, eyePatterns, mouthPatterns } from '../formats/kk/patterns'
import { readEyePatterns, type EyePattern } from '../formats/kk/eyePatterns'
import { readMakerScripts } from './makerScripts'
import { readObjectFields, type ObjectFields } from './objectFields'
import { readSerializedFile } from './serialized'
import { cachedUnityFile, readUnityDirectory, type UnityDecoder } from './unity'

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
  const tree = await readUnityDirectory(source, decode, signal)
  const files = tree.files.filter((f) => (f.flags & 4) !== 0)
  if (files.length !== 1) throw new Error('Expected one serialized Maker menu file')
  const stream = cachedUnityFile(source, tree, files[0]!.ordinal, decode)
  const found = new Map<string, MenuItem[]>()
  try {
    const file = await readSerializedFile(stream, signal)
    let budget = 8 * 1024 * 1024
    const verified = new Set<bigint>()
    for (const { classId, pathId, range } of file.objects.values()) {
      if (classId !== 114) continue
      budget -= range.length
      if (budget < 0) throw new RangeError('Oversized Maker menu data')
      const data = await readObjectFields(stream, file, pathId, signal)
      const name = data.links.name
      if (!name || !Object.hasOwn(menus, name)) continue
      if (found.has(name)) throw new Error('Ambiguous Maker menu: ' + name)
      const script = data.links.pointers.find((p) => p.field === 'm_Script')
      const owner = data.links.pointers.find((p) => p.field === 'm_GameObject')
      if (
        !data.flag('m_Enabled', 'UInt8') ||
        owner?.kind !== 'null' ||
        owner.type !== 'PPtr<GameObject>' ||
        script?.kind !== 'local' ||
        script.type !== 'PPtr<MonoScript>' ||
        file.objects.get(script.pathId)?.classId !== 115
      )
        throw new Error('Invalid Maker menu object: ' + name)
      if (!verified.has(script.pathId)) {
        const fields = await readObjectFields(stream, file, script.pathId, signal)
        if (
          fields.text('m_ClassName') !== 'ExcelData' ||
          fields.text('m_Namespace') !== '' ||
          fields.text('m_AssemblyName') !== 'Assembly-CSharp.dll'
        )
          throw new Error('Expected a Maker ExcelData script')
        verified.add(script.pathId)
      }
      found.set(name, readRows(data, menus[name as keyof typeof menus]))
    }
  } finally {
    stream.clearCache()
  }
  const brows = found.get('cus_eb_ptn'),
    eyes = found.get('cus_e_ptn'),
    mouth = found.get('cus_m_ptn')
  if (!brows || !eyes || !mouth) throw new Error('Missing Maker pattern menus')
  const scripts = await readMakerScripts(characters, ['cha_eyeset_00'], decode, signal)
  const lookup = readEyePatterns(scripts.get('cha_eyeset_00')!)
  return { brows, mouth, eyes: eyes.map(({ id, label }) => ({ ...lookup.get(id)!, label })) }
}
