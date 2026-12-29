import { assertOrigin, maxWindow, span, type ByteSource } from '../../io/source'
import { PackedReader } from '../kk/pack'
import { stringBytes } from './folder'
import type { StudioScene } from './index'
import { SceneReader } from './reader'

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

interface PluginEntry {
  readonly start: number
  readonly value: number
  readonly end: number
}

export interface PluginIndex {
  readonly count: number
  readonly width: number
  readonly body: number
  readonly match?: PluginEntry
}

// Walk only MessagePack headers. Unrelated plugin values can be larger than
// the read window and can contain binary blobs or extension types.
async function unsigned(r: SceneReader, width: number) {
  const view = await r.take(width)
  if (width === 1) return view.getUint8(0)
  if (width === 2) return view.getUint16(0)
  return view.getUint32(0)
}

async function key(r: SceneReader) {
  const tag = await unsigned(r, 1)
  let length: number
  if (tag >= 0xa0 && tag <= 0xbf) length = tag & 31
  else if (tag >= 0xd9 && tag <= 0xdb) length = await unsigned(r, 1 << (tag - 0xd9))
  else return r.fail('Expected a KKEx plugin name')
  if (!length || length > 1024 * 1024) r.fail('Invalid KKEx plugin name length')
  return utf8.decode(await r.take(length))
}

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
  const r = new SceneReader(source, offset, signal)
  const tag = await unsigned(r, 1)
  let count: number
  if ((tag & 0xf0) === 0x80) count = tag & 15
  else if (tag === 0xde || tag === 0xdf) count = await unsigned(r, tag === 0xde ? 2 : 4)
  else return r.fail('Expected a KKEx plugin map')
  if (count > 100000 || count * 3 > r.remaining) r.fail('Invalid KKEx plugin count')
  const body = r.offset
  const names = new Set<string>()
  let match: PluginEntry | undefined
  let budget = 1000000
  let nameBytes = 0

  async function skip(depth: number): Promise<void> {
    if (depth > 64 || --budget < 0) r.fail('KKEx structure exceeds traversal limits')
    const tag = await unsigned(r, 1)
    if (tag < 0x80 || tag >= 0xe0 || tag === 0xc0 || tag === 0xc2 || tag === 0xc3) return
    if (tag === 0xc1) r.fail('Reserved MessagePack tag')
    if (tag < 0xa0 || tag >= 0xdc) {
      const pairs = tag < 0x90 || tag >= 0xde
      const count = tag < 0xa0 ? tag & 15 : await unsigned(r, tag & 1 ? 4 : 2)
      const n = pairs ? count * 2 : count
      if (n > Math.min(r.remaining, budget)) r.fail('Invalid KKEx collection length')
      for (let i = 0; i < n; i++) await skip(depth + 1)
    } else if (tag < 0xc0) {
      r.skip(tag & 31)
    } else if (tag <= 0xc9) {
      const ext = tag >= 0xc7
      const size = await unsigned(r, 1 << (tag - (ext ? 0xc7 : 0xc4)))
      r.skip(size + Number(ext))
    } else if (tag <= 0xd3) {
      r.skip(1 << (tag & 3))
    } else if (tag <= 0xd8) {
      r.skip(1 + (1 << (tag - 0xd4)))
    } else {
      r.skip(await unsigned(r, 1 << (tag - 0xd9)))
    }
  }

  for (let i = 0; i < count; i++) {
    const start = r.offset
    const id = await key(r)
    nameBytes += r.offset - start
    if (nameBytes > 16 * 1024 * 1024) r.fail('KKEx name table exceeds traversal limits')
    if (names.has(id)) r.fail('Duplicate KKEx plugin name')
    names.add(id)
    const value = r.offset
    await skip(0)
    if (visit) visit(id, { start, value, end: r.offset })
    if (id === name) match = { start, value, end: r.offset }
  }
  if (r.remaining) r.fail('Trailing bytes after KKEx plugin map')
  return { count, width: body - offset, body, ...(match && { match }) }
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
