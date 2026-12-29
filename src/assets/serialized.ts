import { assertOrigin, maxWindow, span, subspan, type ByteSource, type Span } from '../io/source'
import { sharedSymbol } from './serializedStrings'

export interface TypeTreeNode {
  readonly level: number
  readonly type: string
  readonly name: string
  readonly byteSize: number
  readonly index: number
  readonly metaFlags: number
  readonly version: number
  readonly flags: number
}

export interface SerializedType {
  readonly classId: number
  readonly stripped: boolean
  readonly scriptTypeIndex: number
  readonly scriptId: string | null
  readonly typeHash: string
  /** Preorder, with null reserved for a file that explicitly omits type trees. */
  readonly nodes: readonly TypeTreeNode[] | null
  readonly range: Span
}

export interface SerializedObject {
  readonly pathId: bigint
  readonly classId: number
  readonly typeIndex: number
  readonly range: Span
}

export interface SerializedScript {
  readonly fileIndex: number
  readonly pathId: bigint
}

export interface SerializedExternal {
  readonly name: string
  readonly guid: string
  readonly type: number
  readonly path: string
}

export interface SerializedFile {
  readonly formatVersion: number
  readonly unityVersion: string
  readonly targetPlatform: number
  readonly littleEndian: boolean
  readonly hasTypeTree: boolean
  readonly metadata: Span
  readonly data: Span
  readonly types: readonly SerializedType[]
  readonly objects: ReadonlyMap<bigint, SerializedObject>
  readonly scripts: readonly SerializedScript[]
  readonly externals: readonly SerializedExternal[]
  readonly userInformation: string
}

const headerSize = 20
const batchSize = 16384
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function fail(offset: number, message: string): never {
  throw new Error('Serialized file at byte ' + offset + ': ' + message)
}

function text(bytes: Uint8Array, offset: number) {
  try {
    return decoder.decode(bytes)
  } catch {
    return fail(offset, 'Invalid UTF-8')
  }
}

class Metadata {
  private readonly bytes: Uint8Array
  private readonly view: DataView
  readonly littleEndian: boolean
  private cursor = 0

  constructor(bytes: Uint8Array, little: boolean) {
    this.bytes = bytes
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    this.littleEndian = little
  }

  get offset() {
    return this.cursor + headerSize
  }

  private take(length: number) {
    const at = this.cursor
    if (length < 0 || length > this.bytes.length - at)
      fail(this.offset, 'Truncated metadata record')
    this.cursor += length
    return at
  }

  bytesOf(length: number) {
    const start = this.take(length)
    return this.bytes.subarray(start, this.cursor)
  }

  byte() {
    return this.view.getUint8(this.take(1))
  }

  flag() {
    const value = this.byte()
    if (value > 1) fail(this.offset - 1, 'Invalid boolean')
    return value === 1
  }

  short() {
    return this.view.getInt16(this.take(2), this.littleEndian)
  }

  int() {
    return this.view.getInt32(this.take(4), this.littleEndian)
  }

  unsigned() {
    return this.view.getUint32(this.take(4), this.littleEndian)
  }

  pathId() {
    this.take((4 - (this.offset % 4)) % 4)
    return this.view.getBigInt64(this.take(8), this.littleEndian)
  }

  hash() {
    return Array.from(this.bytesOf(16), (byte) => byte.toString(16).padStart(2, '0')).join('')
  }

  count(stride: number, limit: number, label: string) {
    const n = this.int()
    if (n < 0 || n > limit || n * stride > this.bytes.length - this.cursor)
      fail(this.offset - 4, 'Invalid or excessive ' + label + ' count')
    return n
  }

  string() {
    const end = this.bytes.indexOf(0, this.cursor)
    if (end === -1) fail(this.offset, 'Unterminated metadata string')
    const value = text(this.bytes.subarray(this.cursor, end), this.offset)
    this.cursor = end + 1
    return value
  }
}

// A large in-memory directory can otherwise finish before an abort event
// has a chance to run, even when the provider completed both reads quickly.
async function checkpoint(signal: AbortSignal) {
  await new Promise<void>((resume) => setTimeout(resume, 0))
  signal.throwIfAborted()
}

async function tree(r: Metadata, remaining: number, signal?: AbortSignal) {
  const count = r.count(24, remaining, 'type tree node')
  if (!count) fail(r.offset - 4, 'Missing type tree root')
  const size = r.int()
  const records = r.bytesOf(24 * count)
  const base = r.offset
  const strings = r.bytesOf(size)
  const cache = new Map<number, string>()
  function symbol(index: number, at: number) {
    if (index >= 0x80000000)
      return sharedSymbol(index & 0x7fffffff) ?? fail(at, 'Unknown shared type tree string')
    if (index >= size || (index > 0 && strings[index - 1] !== 0))
      fail(at, 'Invalid type tree string offset')
    const known = cache.get(index)
    if (known !== undefined) return known
    const end = strings.indexOf(0, index)
    if (end === -1) fail(base + index, 'Unterminated type tree string')
    const value = text(strings.subarray(index, end), base + index)
    cache.set(index, value)
    return value
  }
  const nodes: TypeTreeNode[] = []
  const rows = new DataView(records.buffer, records.byteOffset, records.length)
  const little = r.littleEndian
  for (let i = 0; i < count; i++) {
    if (signal && i && i % batchSize === 0) await checkpoint(signal)
    const start = i * 24
    const offset = base - records.length + start
    const level = rows.getUint8(start + 2)
    if (i === 0 ? level !== 0 : level === 0 || level > nodes[i - 1]!.level + 1)
      fail(offset + 2, 'Invalid type tree level')
    nodes.push({
      version: rows.getInt16(start, little),
      level,
      flags: rows.getUint8(start + 3),
      type: symbol(rows.getUint32(start + 4, little), offset + 4),
      name: symbol(rows.getUint32(start + 8, little), offset + 8),
      byteSize: rows.getInt32(start + 12, little),
      index: rows.getInt32(start + 16, little),
      metaFlags: rows.getInt32(start + 20, little),
    })
  }
  return nodes
}

async function readTypes(r: Metadata, metadata: Span, hasTree: boolean, signal?: AbortSignal) {
  const records: SerializedType[] = []
  let nodesLeft = 250000
  let batch = 0
  for (let n = r.count(23, 65535, 'type'); n > 0; n--) {
    if (signal && batch >= batchSize) {
      await checkpoint(signal)
      batch = 0
    }
    const start = r.offset
    const classId = r.int()
    const stripped = r.flag()
    const scriptTypeIndex = r.short()
    const scriptId = classId === 114 ? r.hash() : null
    const typeHash = r.hash()
    const nodes = hasTree ? await tree(r, nodesLeft, signal) : null
    nodesLeft -= nodes?.length ?? 0
    batch += nodes ? nodes.length % batchSize : 1
    records.push({
      classId,
      stripped,
      scriptTypeIndex,
      scriptId,
      typeHash,
      nodes,
      range: span(metadata, start, r.offset - start),
    })
  }
  return records
}

async function readObjects(
  r: Metadata,
  data: Span,
  types: readonly SerializedType[],
  signal?: AbortSignal,
) {
  const records = new Map<bigint, SerializedObject>()
  const spans: Span[] = []
  for (let n = r.count(20, 500000, 'object'); n > 0; n--) {
    if (signal && records.size && records.size % batchSize === 0) await checkpoint(signal)
    const pathId = r.pathId()
    if (!pathId || records.has(pathId))
      fail(r.offset - 8, 'Null or duplicate object PathID ' + pathId)
    const offset = r.unsigned()
    const length = r.unsigned()
    const typeIndex = r.int()
    const type = types[typeIndex]
    if (!type) fail(r.offset - 4, 'Invalid object type index ' + typeIndex)
    if (length > data.length - offset) fail(r.offset - 12, 'Object outside the data section')
    const range = subspan(data, offset, length)
    records.set(pathId, { pathId, classId: type.classId, typeIndex, range })
    if (length) spans.push(range)
  }
  // Body order can differ from dictionary order. Keep the table in file order.
  spans.sort((a, b) => a.offset - b.offset)
  let end = data.offset
  for (const entry of spans) {
    if (entry.offset < end) fail(entry.offset, 'Overlapping serialized objects')
    end = entry.offset + entry.length
  }
  return records
}

/** Parse the v17 directory only. Offsets refer to this serialized file within its bundle. */
export async function readSerializedFile(
  source: ByteSource,
  signal?: AbortSignal,
): Promise<SerializedFile> {
  signal?.throwIfAborted()
  const bytes = await source.read(0, headerSize, signal)
  signal?.throwIfAborted()
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // The header is big-endian even for little-endian metadata and objects.
  const formatVersion = header.getUint32(8)
  if (formatVersion !== 17) fail(8, 'Unsupported serialized file version ' + formatVersion)
  if (header.getUint32(4) !== source.size) fail(4, 'Incorrect serialized file size')
  const metadataSize = header.getUint32(0)
  const dataOffset = header.getUint32(12)
  if (!metadataSize || metadataSize > maxWindow) fail(0, 'Invalid or excessive metadata size')
  if (dataOffset < headerSize + metadataSize || dataOffset > source.size)
    fail(12, 'Invalid data offset')
  const endian = header.getUint8(16)
  if (endian > 1 || header.getUint8(17) || header.getUint16(18))
    fail(16, 'Invalid byte order or reserved header bytes')
  const littleEndian = endian === 0
  const metadata = span(source, headerSize, metadataSize)
  const data = span(source, dataOffset, source.size - dataOffset)
  const r = new Metadata(await source.read(headerSize, metadataSize, signal), littleEndian)
  signal?.throwIfAborted()
  const unityVersion = r.string()
  if (!unityVersion) fail(headerSize, 'Missing Unity version')
  const targetPlatform = r.int()
  const hasTypeTree = r.flag()
  const types = await readTypes(r, metadata, hasTypeTree, signal)
  signal?.throwIfAborted()
  const objects = await readObjects(r, data, types, signal)
  const scripts: SerializedScript[] = []
  const scriptStart = r.offset + 4
  for (let n = r.count(12, 250000, 'script'); n > 0; n--) {
    if (signal && scripts.length && scripts.length % batchSize === 0) await checkpoint(signal)
    scripts.push({ fileIndex: r.int(), pathId: r.pathId() })
  }
  for (const type of types) {
    if (type.scriptTypeIndex < -1 || type.scriptTypeIndex >= scripts.length)
      fail(type.range.offset + 5, 'Invalid script type index')
  }
  const externals: SerializedExternal[] = []
  for (let n = r.count(22, 100000, 'external'); n > 0; n--) {
    if (signal && externals.length && externals.length % batchSize === 0) await checkpoint(signal)
    externals.push({ name: r.string(), guid: r.hash(), type: r.int(), path: r.string() })
  }
  for (const [i, script] of scripts.entries()) {
    // Zero denotes this file. External references use one-based file indices.
    if (script.fileIndex < 0 || script.fileIndex > externals.length)
      fail(i ? Math.ceil(scriptStart / 4) * 4 + i * 12 : scriptStart, 'Invalid script file index')
  }
  const userInformation = r.string()
  if (r.offset !== headerSize + metadataSize) fail(r.offset, 'Unexpected trailing metadata')
  signal?.throwIfAborted()
  return {
    formatVersion,
    unityVersion,
    targetPlatform,
    littleEndian,
    hasTypeTree,
    metadata,
    data,
    types,
    objects,
    scripts,
    externals,
    userInformation,
  }
}

export function locateObject(file: SerializedFile, pathId: bigint): Span {
  const object = file.objects.get(pathId)
  if (!object) throw new Error('Missing object PathID ' + pathId + ' in ' + file.data.token)
  assertOrigin(file.data, object.range)
  return object.range
}
