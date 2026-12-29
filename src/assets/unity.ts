import {
  assertOrigin,
  byteSource,
  maxWindow,
  span,
  type ByteSource,
  type Origin,
  type Span,
} from '../io/source'
import type { BlockDecoder } from './blocks'
import { DecodedBlocks, type BlockRead } from './unityCache'

/** A reader may defer loading its codec until a compressed span is actually touched. */
export type UnityDecoder = (
  ...args: Parameters<BlockDecoder>
) => ReturnType<BlockDecoder> | Promise<ReturnType<BlockDecoder>>

export interface UnityBlock {
  readonly ordinal: number
  readonly kind: number
  readonly flags: number
  /** Offset and size in the concatenated, uncompressed stream. */
  readonly offset: number
  readonly size: number
  readonly packed: Span
}

export interface UnityFile {
  readonly ordinal: number
  readonly path: string
  readonly flags: number
  readonly offset: number
  readonly size: number
}

export interface UnityDirectory {
  readonly origin: Origin
  readonly format: number
  readonly playerVersion: string
  readonly engineVersion: string
  readonly flags: number
  readonly tableAtEnd: boolean
  readonly table: Span
  readonly tableKind: number
  readonly dataHash: string
  readonly logicalSize: number
  readonly blocks: readonly UnityBlock[]
  readonly files: readonly UnityFile[]
}

const combined = 0x40
const atEnd = 0x80
const padding = 0x200
const maxTableBytes = 4 * 1024 * 1024
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error('UnityFS: ' + message)
}

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function uint64(data: DataView, at: number) {
  const value = data.getBigUint64(at)
  check(value <= BigInt(Number.MAX_SAFE_INTEGER), 'Offset or size exceeds safe addressing range')
  return Number(value)
}

function align(value: number) {
  return Math.ceil(value / 16) * 16
}

async function read(source: ByteSource, range: Span, signal?: AbortSignal) {
  signal?.throwIfAborted()
  assertOrigin(source, range)
  const result = await source.read(range.offset, range.length, signal)
  signal?.throwIfAborted()
  assertOrigin(source, range)
  check(result.byteLength === range.length, 'Incomplete read at byte ' + range.offset)
  return result
}

function compression(flags: number) {
  const kind = flags & 63
  check(kind <= 3, 'Unsupported compression method ' + kind)
  return kind
}

async function unpack(
  decode: UnityDecoder,
  kind: number,
  packed: Uint8Array<ArrayBuffer>,
  size: number,
  offset: number,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  if (!kind) {
    check(packed.length === size, 'Raw size mismatch at byte ' + offset)
    return packed
  }
  let output: Uint8Array<ArrayBuffer>
  try {
    output = await decode(kind, packed, size)
  } catch (error) {
    signal?.throwIfAborted()
    throw new Error('UnityFS: Decode failed at byte ' + offset + ' (' + String(error) + ')', {
      cause: error,
    })
  }
  signal?.throwIfAborted()
  check(
    output instanceof Uint8Array && output.length === size,
    'Decoded size mismatch at byte ' + offset,
  )
  return output
}

async function header(source: ByteSource, origin: Origin, signal?: AbortSignal) {
  // At least 20 fixed bytes follow the version strings. Read short pages so a
  // directory lookup never needs to fetch part of a tail-indexed data block.
  check(origin.size >= 34, 'Truncated header')
  let bytes = await read(source, span(origin, 0, 32), signal)
  const data = view(bytes)
  check(data.getUint32(0) === 0x556e6974 && data.getUint32(4) === 0x79465300, 'Invalid signature')
  const format = data.getUint32(8)
  check(format >= 6 && format <= 8, 'Unsupported format ' + format)
  let first = bytes.indexOf(0, 12)
  let second = first < 0 ? -1 : bytes.indexOf(0, first + 1)
  while (second < 0) {
    const n = bytes.length
    check(n < 512 && n + 16 <= origin.size, 'Unterminated version string')
    const page = await read(source, span(origin, n, 16), signal)
    const next = new Uint8Array(n + 16)
    next.set(bytes)
    next.set(page, n)
    bytes = next
    first = bytes.indexOf(0, 12)
    second = first < 0 ? -1 : bytes.indexOf(0, first + 1)
  }
  const playerVersion = decoder.decode(bytes.subarray(12, first))
  const engineVersion = decoder.decode(bytes.subarray(first + 1, second))
  const at = second + 1
  const fixed = view(await read(source, span(origin, at, 20), signal))
  check(uint64(fixed, 0) === origin.size, 'Bundle length mismatch')
  const packed = fixed.getUint32(8)
  const raw = fixed.getUint32(12)
  const flags = fixed.getUint32(16)
  check((flags & combined) !== 0 && !(flags & ~0x3ff), 'Unsupported archive flags')
  check(
    packed > 0 && packed <= maxTableBytes && raw >= 24 && raw <= maxTableBytes,
    'Invalid table sizes',
  )
  const tableKind = compression(flags)
  check(tableKind !== 0 || packed === raw, 'Raw table size mismatch')
  const engine = /^(\d+)\.(\d+)\.(\d+)/.exec(engineVersion)
  const major = Number(engine?.[1]),
    minor = Number(engine?.[2]),
    patch = Number(engine?.[3])
  // Older engine revisions used the same flag for an incompatible layout.
  if (flags & padding) {
    const minimumMinor = major === 2022 ? 1 : 3
    const minimumPatch = major === 2020 ? 34 : major === 2021 ? 2 : 1
    check(
      major > 2022 ||
        (major >= 2020 &&
          (minor > minimumMinor || (minor === minimumMinor && patch >= minimumPatch))),
      'Unsupported legacy padding flag',
    )
  }
  const aligned = format >= 7 || (major === 2019 && (minor > 4 || (minor === 4 && patch >= 15)))
  const start = aligned ? align(at + 20) : at + 20
  const tableAtEnd = Boolean(flags & atEnd)
  check(packed <= origin.size - start, 'Table overlaps header or end of bundle')
  const table = span(origin, tableAtEnd ? origin.size - packed : start, packed)
  const body = tableAtEnd ? start : start + packed
  const begin = flags & padding ? align(body) : body
  const end = tableAtEnd ? table.offset : origin.size
  check(begin <= end, 'Data padding exceeds available payload')
  return {
    format,
    playerVersion,
    engineVersion,
    flags,
    tableAtEnd,
    table,
    tableKind,
    raw,
    begin,
    end,
  }
}

export async function readUnityDirectory(
  source: ByteSource,
  decode: UnityDecoder,
  signal?: AbortSignal,
): Promise<UnityDirectory> {
  signal?.throwIfAborted()
  const origin = Object.freeze({ token: source.token, version: source.version, size: source.size })
  const { raw, begin, end, ...info } = await header(source, origin, signal)
  const { table, tableKind } = info
  const bytes = await unpack(
    decode,
    tableKind,
    await read(source, table, signal),
    raw,
    table.offset,
    signal,
  )
  const data = view(bytes)
  const dataHash = Array.from(bytes.subarray(0, 16), (b) => b.toString(16).padStart(2, '0')).join(
    '',
  )
  const count = data.getUint32(16)
  check(count > 0 && count <= 262144 && count * 10 <= raw - 24, 'Invalid block count')
  const blocks: UnityBlock[] = []
  let position = 20
  let physical = begin
  let logicalSize = 0
  for (let ordinal = 0; ordinal < count; ordinal++) {
    const size = data.getUint32(position)
    const packed = data.getUint32(position + 4)
    const flags = data.getUint16(position + 8)
    position += 10
    check(!(flags & ~0x7f), 'Unsupported flags on block ' + ordinal)
    const kind = compression(flags)
    check(size > 0 && packed > 0 && packed <= end - physical, 'Invalid extent of block ' + ordinal)
    check(kind !== 0 || size === packed, 'Raw size mismatch on block ' + ordinal)
    blocks.push(
      Object.freeze({
        ordinal,
        kind,
        flags,
        offset: logicalSize,
        size,
        packed: span(origin, physical, packed),
      }),
    )
    physical += packed
    logicalSize += size
    check(Number.isSafeInteger(logicalSize), 'Logical size overflow')
  }
  check(physical === end, 'Unaccounted bytes in block payload')
  const entries = data.getUint32(position)
  position += 4
  check(entries <= 100000 && entries * 21 <= raw - position, 'Invalid file count')
  const files: UnityFile[] = []
  for (let ordinal = 0; ordinal < entries; ordinal++) {
    check(raw - position >= 21, 'Truncated file record ' + ordinal)
    const offset = uint64(data, position)
    const size = uint64(data, position + 8)
    const flags = data.getUint32(position + 16)
    position += 20
    const stop = bytes.indexOf(0, position)
    check(stop > position && stop - position <= 65535, 'Invalid file path at record ' + ordinal)
    const path = decoder.decode(bytes.subarray(position, stop))
    position = stop + 1
    check(size <= logicalSize - offset, 'File ' + ordinal + ' exceeds the logical data stream')
    files.push(Object.freeze({ ordinal, path, flags, offset, size }))
  }
  check(position === raw, 'Trailing bytes in directory')
  signal?.throwIfAborted()
  assertOrigin(source, origin)
  return Object.freeze({
    ...info,
    origin,
    dataHash,
    logicalSize,
    blocks: Object.freeze(blocks),
    files: Object.freeze(files),
  })
}

function firstBlock(blocks: readonly UnityBlock[], offset: number) {
  let lo = 0,
    hi = blocks.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    const block = blocks[mid]!
    if (block.offset + block.size <= offset) lo = mid + 1
    else hi = mid
  }
  return lo
}

export function unityFileOrigin(directory: UnityDirectory, ordinal: number): Origin {
  const { origin, files } = directory
  const file = files[ordinal]
  check(Number.isSafeInteger(ordinal) && file?.ordinal === ordinal, 'Invalid file ordinal')
  const token = JSON.stringify(['UnityFS', origin.token, ordinal])
  const version = JSON.stringify([origin.version, origin.size, file.offset, file.size])
  return Object.freeze({ token, version, size: file.size })
}

/** Read the selected logical file by record number. Duplicate display paths are independent. */
export function unityFile(
  source: ByteSource,
  directory: UnityDirectory,
  ordinal: number,
  decode: UnityDecoder,
): ByteSource {
  return openFile(source, directory, ordinal, decode)
}

export interface CachedUnityFile extends ByteSource {
  readonly cachedBytes: number
  clearCache(): void
}

/**
 * Cache decoded blocks for repeated reads of a single immutable file.
 * The default is 32 MiB per reader, with a hard maximum of 64 MiB.
 * Clearing drops all resident blocks and prevents pending reads refilling them.
 */
export function cachedUnityFile(
  source: ByteSource,
  directory: UnityDirectory,
  ordinal: number,
  decode: UnityDecoder,
  cacheBytes = 32 * 1024 * 1024,
): CachedUnityFile {
  const origin = { ...directory.origin }
  assertOrigin(source, origin)
  const child = unityFileOrigin(directory, ordinal)
  const cache = new DecodedBlocks(cacheBytes)
  return Object.freeze({
    ...child,
    get cachedBytes() {
      return cache.bytes
    },
    clearCache() {
      cache.clear()
    },
    async read(offset: number, length: number, signal?: AbortSignal) {
      const request = cache.begin()
      try {
        assertOrigin(source, origin)
        const reader = openFile(source, directory, ordinal, decode, request)
        assertOrigin(reader, child)
        const bytes = await reader.read(offset, length, signal)
        signal?.throwIfAborted()
        assertOrigin(source, origin)
        request.commit()
        return bytes
      } catch (error) {
        if (
          source.token !== origin.token ||
          source.version !== origin.version ||
          source.size !== origin.size
        )
          cache.clear()
        throw error
      }
    },
  })
}

function openFile(
  source: ByteSource,
  directory: UnityDirectory,
  ordinal: number,
  decode: UnityDecoder,
  cache?: BlockRead,
): ByteSource {
  const { origin, blocks, files } = directory
  assertOrigin(source, origin)
  const child = unityFileOrigin(directory, ordinal)
  const file = files[ordinal]!
  return byteSource(child, async (range, signal) => {
    assertOrigin(source, origin)
    const start = file.offset + range.offset
    const end = start + range.length
    const first = firstBlock(blocks, start)
    let last = first
    let cursor = start
    let packedBytes = 0
    // Reject oversized compressed blocks before fetching any part of the range.
    while (cursor < end) {
      const block = blocks[last++]
      check(
        block && block.offset <= cursor && block.offset + block.size > cursor,
        'Incomplete block table',
      )
      assertOrigin(origin, block.packed)
      if (block.kind) {
        packedBytes += block.packed.length
        check(
          block.packed.length <= maxWindow && block.size <= maxWindow,
          'Compressed block ' + block.ordinal + ' exceeds the decoder limit',
        )
        check(packedBytes <= 3 * maxWindow, 'Packed data exceeds the read budget')
      }
      cursor = Math.min(end, block.offset + block.size)
    }
    const result = new Uint8Array(range.length)
    for (let i = first; i < last; i++) {
      const block = blocks[i]!
      const from = Math.max(start, block.offset)
      const to = Math.min(end, block.offset + block.size)
      const skip = from - block.offset
      const length = to - from
      if (!block.kind) {
        const part = span(origin, block.packed.offset + skip, length)
        result.set(await read(source, part, signal), from - start)
      } else {
        let decoded = cache?.get(block)
        if (!decoded) {
          const bytes = await read(source, block.packed, signal)
          decoded = await unpack(decode, block.kind, bytes, block.size, block.packed.offset, signal)
          cache?.add(block, decoded)
        }
        result.set(decoded.subarray(skip, skip + length), from - start)
      }
    }
    assertOrigin(source, origin)
    return { origin: range, bytes: result }
  })
}
