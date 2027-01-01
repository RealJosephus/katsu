import { assertOrigin, span, type ByteSource, type Span } from '../io/source'
import { memberFields, uint64, view } from './zipFields'

export interface ZipEntry {
  /** Central directory record, including variable fields. */
  readonly record: Span
  readonly nameBytes: Span
  readonly name: string
  readonly encoding: 'utf-8' | 'cp437' | 'unicode-path'
  readonly flags: number
  readonly method: number
  readonly checksum: number
  readonly size: number
  readonly packedSize: number
  readonly wideSizes: boolean
  readonly localOffset: number
  /** Exclusive upper bound on this member, regardless of central directory order. */
  readonly limit: number
  readonly directory: boolean
  readonly issue?: string
}

export interface ZipDirectory {
  readonly directory: Span
  readonly comment: Span
  readonly zip64: boolean
  /** Preserve on-disk order and duplicate names. */
  readonly entries: readonly ZipEntry[]
}

export interface ZipLocation {
  readonly header: Span
  /** This is the outer ZIP payload. Only method 0 has byte-addressable contents. */
  readonly payload: Span
  readonly descriptor?: Span
}

const pageSize = 64 * 1024
const endSize = 22
const locatorSize = 20
const maximumComment = 0xffff

function join(a: Uint8Array, b: Uint8Array) {
  if (!a.length) return b
  const result = new Uint8Array(a.length + b.length)
  result.set(a)
  result.set(b, a.length)
  return result
}

/** Search for a terminal record, not a signature inside a filename or archive comment. */
async function trailer(source: ByteSource, signal?: AbortSignal) {
  if (source.size < endSize) throw new Error('Truncated ZIP trailer')
  const initial = Math.min(endSize + locatorSize, source.size)
  let start = source.size - initial
  let bytes: Uint8Array = await source.read(start, initial, signal)
  for (;;) {
    const data = view(bytes)
    for (let at = bytes.length - endSize; at >= 0; at--) {
      if (data.getUint32(at, true) !== 0x06054b50) continue
      const length = data.getUint16(at + 20, true)
      if (at + endSize + length !== bytes.length) continue
      const end = start + at
      const disk = data.getUint16(at + 4, true)
      const firstDisk = data.getUint16(at + 6, true)
      const here = data.getUint16(at + 8, true)
      let count = data.getUint16(at + 10, true)
      let size = data.getUint32(at + 12, true)
      let offset = data.getUint32(at + 16, true)
      const zip64 = offset + size !== end
      if (zip64) {
        const locator = at - locatorSize
        if (locator < 0 || data.getUint32(locator, true) !== 0x07064b50) continue
        if (data.getUint32(locator + 4, true) || data.getUint32(locator + 16, true) !== 1)
          throw new Error('Invalid ZIP64 disk layout')
        const wideOffset = uint64(data, locator + 8)
        const available = end - locatorSize - wideOffset
        if (available < 56) throw new Error('Truncated ZIP64 trailer')
        const wide = view(await source.read(wideOffset, 56, signal))
        if (wide.getUint32(0, true) !== 0x06064b50 || uint64(wide, 4) !== available - 12)
          throw new Error('Invalid ZIP64 trailer')
        if (
          wide.getUint32(16, true) ||
          wide.getUint32(20, true) ||
          uint64(wide, 24) !== uint64(wide, 32)
        )
          throw new Error('Multi-disk ZIP64 archives are unsupported')
        function expanded(value: number, field: number, max: number) {
          const actual = uint64(wide, field)
          if (value !== max && value !== actual) throw new Error('Inconsistent ZIP64 trailer')
          return actual
        }
        expanded(here, 24, 0xffff)
        count = expanded(count, 32, 0xffff)
        size = expanded(size, 40, 0xffffffff)
        offset = expanded(offset, 48, 0xffffffff)
        if (size !== wideOffset - offset) throw new Error('Invalid ZIP64 directory bounds')
      }
      if (
        (!zip64 && here !== count) ||
        [disk, firstDisk].some((id) => id !== 0 && !(zip64 && id === 0xffff))
      )
        throw new Error('Multi-disk ZIP archives are unsupported')
      if (count > Math.floor(size / 46)) throw new Error('Invalid ZIP directory count')
      return {
        count,
        zip64,
        directory: span(source, offset, size),
        comment: span(source, end + endSize, length),
      }
    }
    // Most archives have no comment. Pay for the longer search only on a miss.
    if (!start || bytes.length > initial) throw new Error('Missing or inconsistent ZIP trailer')
    const extra = Math.min(start, maximumComment)
    start -= extra
    bytes = join(await source.read(start, extra, signal), bytes)
  }
}

type Member = Omit<ZipEntry, 'limit' | 'issue'>

function issue(member: Member) {
  const path = member.name.replaceAll('\\', '/')
  const relative = member.directory ? path.slice(0, -1) : path
  if (
    /^[A-Za-z]:|\0/.test(path) ||
    relative.split('/').some((part) => !part || part === '.' || part === '..')
  )
    return 'Unsafe ZIP member path'
  if (member.flags & 0x2041) return 'Encrypted ZIP members are unsupported'
  if (member.flags & ~0x080e) return 'Unsupported ZIP member flags'
  if (member.method !== 0 && member.method !== 8)
    return 'Unsupported ZIP compression method ' + member.method
  if (!member.method && member.size !== member.packedSize) return 'Inconsistent stored ZIP sizes'
  return undefined
}

/** For an embedded table addressed solely by its directory ordinal. Repeated
 * interior separators are significant in its stored name. Validate the path
 * and all storage flags again without creating a normalized lookup alias. */
export function embeddedTable(entry: ZipEntry): ZipEntry {
  const name = entry.name.replaceAll('\\', '/').replace(/\/{2,}/g, '/')
  if (name.length === entry.name.length) return entry
  const problem = issue({ ...entry, name })
  if (problem) throw new Error(problem + ': ' + entry.name)
  const { issue: _issue, ...table } = entry
  return Object.freeze(table)
}

function membersWithLimits(rows: Member[], end: number) {
  const sorted = rows.slice().sort((a, b) => a.localOffset - b.localOffset)
  const bounds = new Map<number, number>()
  for (let i = 0; i < sorted.length; i++) {
    const row = sorted[i]!
    const limit = sorted[i + 1]?.localOffset ?? end
    if (limit === row.localOffset) throw new Error('Shared ZIP local header')
    if (row.packedSize > limit - row.localOffset - 30 - row.nameBytes.length)
      throw new Error('Overlapping ZIP member at byte ' + row.localOffset)
    bounds.set(row.localOffset, limit)
  }
  return rows.map((row) => {
    const problem = issue(row)
    return Object.freeze({
      ...row,
      limit: bounds.get(row.localOffset)!,
      ...(problem && { issue: problem }),
    })
  })
}

/** Read the directory in bounded pages. Retain at most one incomplete record across reads. */
export async function readZipDirectory(
  source: ByteSource,
  signal?: AbortSignal,
): Promise<ZipDirectory> {
  signal?.throwIfAborted()
  const { count, zip64, directory, comment } = await trailer(source, signal)
  const entries: Member[] = []
  let tail: Uint8Array = new Uint8Array()
  const end = directory.offset + directory.length
  for (let next = directory.offset; next < end;) {
    const start = next - tail.length
    const chunk = await source.read(next, Math.min(pageSize, end - next), signal)
    next += chunk.length
    const bytes = join(tail, chunk)
    const data = view(bytes)
    let at = 0
    while (entries.length < count && bytes.length - at >= 46) {
      if (data.getUint32(at, true) !== 0x02014b50)
        throw new Error('Invalid ZIP directory record at byte ' + (start + at))
      const nameSize = data.getUint16(at + 28, true)
      const extraSize = data.getUint16(at + 30, true)
      const length = 46 + nameSize + extraSize + data.getUint16(at + 32, true)
      if (length > bytes.length - at) break
      const nameAt = at + 46
      const extraAt = nameAt + nameSize
      const fields = memberFields(
        view(bytes.subarray(at, nameAt)),
        bytes.subarray(nameAt, extraAt),
        bytes.subarray(extraAt, extraAt + extraSize),
        false,
      )
      entries.push({
        ...fields,
        record: span(source, start + at, length),
        nameBytes: span(source, start + nameAt, nameSize),
        directory: /[\\/]$/.test(fields.name),
      })
      at += length
    }
    tail = bytes.subarray(at)
    if (entries.length === count && end - next + tail.length > 6 + 0xffff)
      throw new Error('Unexpected data after ZIP directory')
  }
  if (entries.length !== count) throw new Error('Truncated ZIP directory record')
  if (tail.length) {
    // The optional digital signature remains in the raw directory span.
    if (
      tail.length < 6 ||
      view(tail).getUint32(0, true) !== 0x05054b50 ||
      view(tail).getUint16(4, true) !== tail.length - 6
    )
      throw new Error('Unexpected data after ZIP directory')
  }
  signal?.throwIfAborted()
  return Object.freeze({
    directory,
    comment,
    zip64,
    entries: Object.freeze(membersWithLimits(entries, directory.offset)),
  })
}

async function readDescriptor(
  source: ByteSource,
  entry: ZipEntry,
  at: number,
  wide: boolean,
  signal?: AbortSignal,
) {
  const length = wide ? 20 : 12
  const remaining = entry.limit - at
  if (remaining < length) throw new Error('Truncated ZIP data descriptor')
  const data = view(await source.read(at, Math.min(length + 4, remaining), signal))
  const matches = (start: number) =>
    data.getUint32(start, true) === entry.checksum &&
    (wide
      ? data.getBigUint64(start + 4, true) === BigInt(entry.packedSize) &&
        data.getBigUint64(start + 12, true) === BigInt(entry.size)
      : data.getUint32(start + 4, true) === entry.packedSize &&
        data.getUint32(start + 8, true) === entry.size)
  if (remaining >= length + 4 && data.getUint32(0, true) === 0x08074b50 && matches(4))
    return span(source, at, length + 4)
  if (matches(0)) return span(source, at, length)
  throw new Error('Inconsistent ZIP data descriptor at byte ' + at)
}

/** Check a selected local header and its optional trailing descriptor before locating the payload. */
export async function locateZipEntry(
  source: ByteSource,
  entry: ZipEntry,
  signal?: AbortSignal,
): Promise<ZipLocation> {
  signal?.throwIfAborted()
  assertOrigin(source, entry.record)
  assertOrigin(source, entry.nameBytes)
  if (entry.issue) throw new Error(entry.issue + ': ' + entry.name)
  if (entry.directory) throw new Error('ZIP directory has no file contents: ' + entry.name)
  const at = entry.localOffset
  const header = view(await source.read(at, 30, signal))
  if (header.getUint32(0, true) !== 0x04034b50)
    throw new Error('Invalid ZIP local header at byte ' + at)
  const nameSize = header.getUint16(26, true)
  const extraSize = header.getUint16(28, true)
  const length = 30 + nameSize + extraSize
  if (entry.packedSize > entry.limit - at - length)
    throw new Error('ZIP payload exceeds local member bounds at byte ' + at)
  if (nameSize !== entry.nameBytes.length) throw new Error('Inconsistent ZIP filename length')
  const rawName = await source.read(at + 30, nameSize, signal)
  const expected = await source.read(entry.nameBytes.offset, nameSize, signal)
  if (!rawName.every((byte, i) => expected[i] === byte))
    throw new Error('Inconsistent ZIP filename')
  const extra = extraSize
    ? await source.read(at + 30 + nameSize, extraSize, signal)
    : new Uint8Array()
  const local = memberFields(header, rawName, extra, true)
  const hasDescriptor = Boolean(entry.flags & 8)
  const valid = (value: number, expected: number) =>
    value === expected || (hasDescriptor && value === 0)
  if (
    local.method !== entry.method ||
    local.flags !== entry.flags ||
    (local.encoding === 'unicode-path' && local.name !== entry.name) ||
    !valid(local.checksum, entry.checksum) ||
    !valid(local.size, entry.size) ||
    !valid(local.packedSize, entry.packedSize)
  )
    throw new Error('Inconsistent ZIP local header at byte ' + at)
  const payload = span(source, at + length, entry.packedSize)
  const descriptor = hasDescriptor
    ? await readDescriptor(
        source,
        entry,
        payload.offset + payload.length,
        local.wideSizes || entry.wideSizes,
        signal,
      )
    : undefined
  signal?.throwIfAborted()
  return { header: span(source, at, length), payload, ...(descriptor && { descriptor }) }
}
