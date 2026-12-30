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
