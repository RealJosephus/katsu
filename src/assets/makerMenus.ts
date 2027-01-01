import type { ByteSource } from '../io/source'
import { readObjectFields, type ObjectFields } from './objectFields'
import { readSerializedFile } from './serialized'
import { cachedUnityFile, readUnityDirectory, type UnityDecoder } from './unity'

/** Read only named, standalone ExcelData assets. All Maker tables must
 * resolve their local script in the same serialized file. */
export async function readMakerMenus(
  source: ByteSource,
  names: readonly string[],
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const tree = await readUnityDirectory(source, decode, signal)
  const files = tree.files.filter((f) => (f.flags & 4) !== 0)
  if (files.length !== 1) throw new Error('Expected one serialized Maker menu file')
  const stream = cachedUnityFile(source, tree, files[0]!.ordinal, decode)
  const found = new Map<string, ObjectFields>()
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
      if (!name || !names.includes(name)) continue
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
      found.set(name, data)
    }
  } finally {
    stream.clearCache()
  }
  for (const name of names) if (!found.has(name)) throw new Error('Missing Maker menu: ' + name)
  return found
}

/** Match the window types configured on the two opening panels. The face
 * detail panel in this player uses the first face paint window title. */
export async function readMakerDetailTitles(
  source: ByteSource,
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const menus = await readMakerMenus(source, ['cus_selectlist'], decode, signal)
  const data = menus.get('cus_selectlist')!
  const count = data.count('list')
  if (count > 4096) throw new RangeError('Oversized Maker selection list')
  const titles = new Map<string, string>()
  for (let i = 0; i < count; i++) {
    const row = 'list[' + i + '].list'
    if (!data.count(row)) continue
    if (data.count(row) !== 9) throw new Error('Invalid Maker selection row')
    const key = data.text(row + '[1]')
    if (key !== 'FacePaint01' && key !== 'BodyDetail') continue
    const title = data.text(row + '[2]')
    if (
      titles.has(key) ||
      !title ||
      title.includes('\0') ||
      data.text(row + '[0]') !== (key === 'FacePaint01' ? '15' : '17') ||
      [3, 4, 5, 6, 7, 8].some((index) => data.text(row + '[' + index + ']') !== '0')
    )
      throw new Error('Invalid Maker skin detail window: ' + key)
    titles.set(key, title)
  }
  const face = titles.get('FacePaint01'),
    body = titles.get('BodyDetail')
  if (!face || !body) throw new Error('Missing Maker skin detail window')
  return { face, body }
}
