import { assertOrigin, maxWindow, span, type ByteSource } from '../../io/source'
import { PackedReader } from '../kk/pack'
import { stringBytes } from './folder'
import type { StudioScene } from './index'
import { indexPlugins, type PluginEntry, type PluginIndex } from '../kk/plugins'
export type { PluginIndex } from '../kk/plugins'

export async function pluginIndex(
  source: ByteSource,
  scene: StudioScene,
  name: string | null,
  signal?: AbortSignal,
  visit?: (id: string, entry: PluginEntry) => void,
): Promise<PluginIndex> {
  signal?.throwIfAborted()
  assertOrigin(source, scene.roots)
  if (name !== null) stringBytes(name)
  if (!scene.extension) return { count: 0, width: 0, body: source.size }
  const { offset, length } = scene.extension
  assertOrigin(source, scene.extension)
  if (offset + length !== source.size) throw new Error('Invalid KKEx boundary')
  return indexPlugins(source, scene.extension, name, signal, visit)
}

/** Collect selected plugin spans in one traversal. Publish only after validating the entire map. */
export async function locatePlugins(
  source: ByteSource,
  scene: StudioScene,
  names: readonly string[],
  signal?: AbortSignal,
) {
  const wanted = new Set(names)
  const result = new Map<string, ReturnType<typeof span>>()
  await pluginIndex(source, scene, null, signal, (id, range) => {
    if (wanted.has(id)) result.set(id, span(source, range.value, range.end - range.value))
  })
  return result
}

export function checkedPlugin(value: Uint8Array, offset = 0) {
  if (value.length > maxWindow)
    throw new RangeError('KKEx plugin exceeds the ' + maxWindow + ' byte editing limit')
  // Only the targeted plugin is decoded far enough to validate its envelope.
  const reader = new PackedReader(value, offset)
  if (reader.array() !== 2 || reader.natural() > 0x7fffffff)
    throw new Error('Expected a KKEx version and data map')
  let fields = 0
  reader.map(() => {
    if (++fields > 100000) throw new RangeError('Too many KKEx plugin fields')
    reader.skip()
  })
  reader.finish()
}

export async function pluginValue(source: ByteSource, index: PluginIndex, signal?: AbortSignal) {
  if (!index.match) return undefined
  const { value, end } = index.match
  const bytes = await source.read(value, end - value, signal)
  checkedPlugin(bytes, value)
  return bytes
}

/** Locate the exact encoded value without loading the payload. */
export async function locatePlugin(
  source: ByteSource,
  scene: StudioScene,
  name: string,
  signal?: AbortSignal,
) {
  const { match } = await pluginIndex(source, scene, name, signal)
  return match && span(source, match.value, match.end - match.value)
}

/** Return the exact [version, data] value, including its MessagePack array header. */
export async function readPlugin(
  source: ByteSource,
  scene: StudioScene,
  name: string,
  signal?: AbortSignal,
) {
  const index = await pluginIndex(source, scene, name, signal)
  return pluginValue(source, index, signal)
}
