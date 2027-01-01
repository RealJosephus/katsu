import type { ByteSource } from '../io/source'
import { readObjectFields } from './objectFields'
import type { SerializedFile } from './serialized'

/** Public bundle keys can deliberately differ from the target object's
 * internal m_Name. Use only declared exports and select the requested type. */
export async function resolveBundleObject(
  source: ByteSource,
  file: SerializedFile,
  name: string,
  classId: number,
  signal?: AbortSignal,
) {
  if (!name || name.includes('\0')) throw new Error('Invalid bundle asset name')
  const roots = [...file.objects.values()].filter((o) => o.classId === 142)
  if (roots.length !== 1) throw new Error('Expected a unique AssetBundle directory')
  const root = await readObjectFields(source, file, roots[0]!.pathId, signal)
  const count = root.count('m_Container')
  const pointers = new Map(root.links.pointers.map((p) => [p.field, p]))
  const matches = []
  const shortName = name.toLowerCase()
  for (let i = 0; i < count; i++) {
    const field = 'm_Container[' + i + ']'
    const key = root.text(field + '.first')
    const basename = key.slice(key.lastIndexOf('/') + 1).replace(/\.[^./]+$/, '')
    if (key !== name && basename.toLowerCase() !== shortName) continue
    const pointer = pointers.get(field + '.second.asset')
    if (!pointer || pointer.kind !== 'local') throw new Error('Unresolved bundle object: ' + key)
    const object = file.objects.get(pointer.pathId)
    if (object?.classId === classId) matches.push({ key, pathId: pointer.pathId })
  }
  const exact = matches.filter((m) => m.key === name)
  const candidates = exact.length ? exact : matches
  if (candidates.length !== 1)
    throw new Error((candidates.length ? 'Ambiguous' : 'Missing') + ' bundle asset: ' + name)
  return candidates[0]!
}
