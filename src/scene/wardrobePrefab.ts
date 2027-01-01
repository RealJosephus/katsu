import {
  assertOrigin,
  batchLimit,
  byteSource,
  readSpans,
  span,
  type ByteSource,
} from '../io/source'
import type { SerializedObject } from '../assets/serialized'
import { readMaterialSet } from '../assets/material'
import { readPrefabLines } from '../assets/lineRenderer'
import { readWardrobeControllers } from '../assets/wardrobeControllers'
import type { UnityDecoder } from '../assets/unity'
import {
  openSerializedBundle,
  resolveBundleEntry,
  type BundleObjectRef,
} from '../assets/bundleObject'
import { readPrefabScene } from './unity'

const componentClasses = new Set([1, 4, 23, 33, 114, 115, 120, 137])

/** Raw UnityFS blocks are contiguous. Gather only the selected entry's
 * small component ranges in file order. Follow actual pointers as usual,
 * including valid references outside a producer's preload hints. */
async function componentSource(
  source: ByteSource,
  bundle: Awaited<ReturnType<typeof openSerializedBundle>>,
  preload: () => readonly SerializedObject[],
  signal?: AbortSignal,
) {
  const { tree, stream, ordinal } = bundle
  if (!source.readBatch || tree.blocks.some((b) => b.kind !== 0)) return stream
  const records = new Map<number, number>()
  let total = 0
  for (const { classId, range } of preload()) {
    if (!componentClasses.has(classId) || records.has(range.offset) || range.length > 4096) continue
    assertOrigin(stream, range)
    if (records.size >= batchLimit || total + range.length > 4 * 1024 * 1024) return stream
    records.set(range.offset, range.length)
    total += range.length
  }
  if (records.size < 2) return stream
  const start = tree.blocks[0]!.packed.offset + tree.files[ordinal]!.offset
  const offsets = new Map<number, number>()
  let cursor = 0
  const ranges = [...records]
    .sort(([a], [b]) => a - b)
    .map(([offset, length]) => {
      offsets.set(offset, cursor)
      cursor += length
      return span(tree.origin, start + offset, length)
    })
  const bytes = await readSpans(source, ranges, signal)
  return byteSource(stream, async (range, signal) => {
    assertOrigin(source, tree.origin)
    const at = offsets.get(range.offset)
    const data =
      at !== undefined && records.get(range.offset) === range.length
        ? bytes.slice(at, at + range.length)
        : await stream.read(range.offset, range.length, signal)
    assertOrigin(source, tree.origin)
    return { origin: stream, bytes: data }
  })
}

/** Revalidate the chosen export inside the archive opened by this worker. */
export async function readWardrobePrefab(
  source: ByteSource,
  name: string,
  selection: BundleObjectRef,
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const bundle = await openSerializedBundle(source, decode, signal)
  const { stream, file, ordinal } = bundle
  try {
    if (ordinal !== selection.ordinal) throw new Error('Wardrobe prefab file changed')
    const { binding, preload } = await resolveBundleEntry(stream, file, name, 1, signal, selection)
    const input = await componentSource(source, bundle, preload, signal)
    const scene = await readPrefabScene(input, file, binding.pathId, signal)
    const lines = await readPrefabLines(input, file, scene.hierarchy, signal)
    const behaviours = await readWardrobeControllers(input, file, scene.hierarchy, signal)
    function* slots() {
      for (const part of scene.parts) yield* part.rig.materials
      for (const line of lines) yield* line.rig.materials
    }
    const surfaces = await readMaterialSet(input, file, slots(), signal)
    return { ...scene, ...surfaces, behaviours, lines }
  } finally {
    stream.clearCache()
  }
}
