import type { ByteSource } from '../io/source'
import { readObjectFields } from './objectFields'
import { readSerializedFile, type SerializedFile } from './serialized'
import { cachedUnityFile, readUnityDirectory, type UnityDecoder } from './unity'

export interface BundleExport {
  readonly key: string
  readonly pathId: bigint
  readonly fileId: number
  /** Null for nonlocal, missing or null pointers. */
  readonly classId: number | null
}

export interface BundleExports {
  readonly ordinal: number
  readonly entries: readonly BundleExport[]
}

export interface BundleObjectRef {
  readonly ordinal: number
  readonly key: string
  readonly pathId: bigint
}

export async function openSerializedBundle(
  source: ByteSource,
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const tree = await readUnityDirectory(source, decode, signal)
  const files = tree.files.filter((f) => (f.flags & 4) !== 0)
  if (files.length !== 1) throw new Error('Expected one serialized bundle file')
  const { ordinal } = files[0]!
  const stream = cachedUnityFile(source, tree, ordinal, decode)
  try {
    return { ordinal, stream, tree, file: await readSerializedFile(stream, signal) }
  } catch (error) {
    stream.clearCache()
    throw error
  }
}

async function exportTable(source: ByteSource, file: SerializedFile, signal?: AbortSignal) {
  const roots = [...file.objects.values()].filter((o) => o.classId === 142)
  if (roots.length !== 1) throw new Error('Expected a unique AssetBundle directory')
  const root = await readObjectFields(source, file, roots[0]!.pathId, signal)
  const count = root.count('m_Container')
  const pointers = new Map(root.links.pointers.map((p) => [p.field, p]))
  const entries: BundleExport[] = []
  for (let i = 0; i < count; i++) {
    const field = 'm_Container[' + i + ']'
    const key = root.text(field + '.first')
    const pointer = pointers.get(field + '.second.asset')
    if (!pointer) throw new Error('Missing bundle pointer: ' + key)
    const { pathId, fileId } = pointer
    const classId = pointer.kind === 'local' ? (file.objects.get(pathId)?.classId ?? null) : null
    entries.push({ key, pathId, fileId, classId })
  }
  signal?.throwIfAborted()
  return { entries, root, pointers }
}

/** Read the export directory without loading any of the exported objects. */
export async function readBundleExports(
  source: ByteSource,
  decode: UnityDecoder,
  signal?: AbortSignal,
): Promise<BundleExports> {
  const { stream, file, ordinal } = await openSerializedBundle(source, decode, signal)
  try {
    return { ordinal, entries: (await exportTable(stream, file, signal)).entries }
  } finally {
    stream.clearCache()
  }
}

/** Public bundle keys can deliberately differ from the target object's
 * internal m_Name. Keep all matches of the requested type, in directory order. */
export function matchBundleExports(
  entries: readonly BundleExport[],
  name: string,
  classId: number,
  selection?: Pick<BundleObjectRef, 'key' | 'pathId'>,
) {
  if (!name || name.includes('\0')) throw new Error('Invalid bundle asset name')
  const matches = []
  const shortName = name.toLowerCase()
  for (const { key, pathId, classId: type } of entries) {
    const basename = key.slice(key.lastIndexOf('/') + 1).replace(/\.[^./]+$/, '')
    if (key !== name && basename.toLowerCase() !== shortName) continue
    if (type === null) throw new Error('Unresolved bundle object: ' + key)
    if (type === classId) matches.push({ key, pathId })
  }
  const exact = matches.filter((m) => m.key === name)
  const candidates = exact.length ? exact : matches
  // Restrict an already validated name and type query. A supplied PathID
  // never authorizes an arbitrary object or a shadowed short name.
  return selection
    ? candidates.filter((c) => c.key === selection.key && c.pathId === selection.pathId)
    : candidates
}

export async function resolveBundleEntry(
  source: ByteSource,
  file: SerializedFile,
  name: string,
  classId: number,
  signal?: AbortSignal,
  selection?: Pick<BundleObjectRef, 'key' | 'pathId'>,
) {
  const { entries, root, pointers } = await exportTable(source, file, signal)
  const candidates = matchBundleExports(entries, name, classId, selection)
  if (candidates.length !== 1)
    throw new Error((candidates.length ? 'Ambiguous' : 'Missing') + ' bundle asset: ' + name)
  const binding = candidates[0]!
  function preload() {
    // The table is a read hint only. Some producers omit it altogether.
    if (!pointers.has('m_PreloadTable[0]')) return []
    const index = entries.findIndex(
      (e) => e.key === binding.key && e.pathId === binding.pathId && e.classId === classId,
    )
    const field = 'm_Container[' + index + '].second.'
    const start = root.int(field + 'preloadIndex')
    const size = root.int(field + 'preloadSize')
    if (start < 0 || size <= 0 || start > root.count('m_PreloadTable') - size) return []
    const objects = []
    for (let i = 0; i < size; i++) {
      const pointer = pointers.get('m_PreloadTable[' + (start + i) + ']')
      if (pointer?.kind === 'local') objects.push(file.objects.get(pointer.pathId)!)
    }
    return objects
  }
  return { binding, preload }
}

export async function resolveBundleObject(...args: Parameters<typeof resolveBundleEntry>) {
  return (await resolveBundleEntry(...args)).binding
}
