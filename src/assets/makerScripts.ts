import type { ByteSource } from '../io/source'
import { readObjectFields } from './objectFields'
import { readSerializedFile } from './serialized'
import { cachedUnityFile, readUnityDirectory, type UnityDecoder } from './unity'

export async function readMakerScripts(
  source: ByteSource,
  names: readonly string[],
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const tree = await readUnityDirectory(source, decode, signal)
  const results = new Map<string, Uint8Array>()
  const files = tree.files.filter((f) => (f.flags & 4) !== 0)
  if (files.length !== 1) throw new Error('Expected one serialized Maker file')
  const stream = cachedUnityFile(source, tree, files[0]!.ordinal, decode)
  try {
    const file = await readSerializedFile(stream, signal)
    let budget = 8 * 1024 * 1024
    for (const { pathId, classId, range } of file.objects.values()) {
      if (classId !== 49) continue
      budget -= range.length
      if (budget < 0) throw new RangeError('Oversized Maker scripts')
      const record = await readObjectFields(stream, file, pathId, signal)
      const name = record.links.name
      if (!name || !names.includes(name)) continue
      if (results.has(name)) throw new Error('Ambiguous Maker script: ' + name)
      results.set(name, record.binaryString('m_Script'))
    }
    for (const name of names)
      if (!results.has(name)) throw new Error('Missing Maker script: ' + name)
    return results
  } finally {
    stream.clearCache()
  }
}
