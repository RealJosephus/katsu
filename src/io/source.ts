/** A token identifies a source. Each version denotes one immutable snapshot. */
export interface Origin {
  readonly token: string
  readonly version: string
  readonly size: number
}

export interface ByteSource extends Origin {
  /** The caller owns the returned buffer and may transfer it to another thread. */
  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>>
  /** Concatenate exact ranges in order, without reading intervening bytes. */
  readBatch?(ranges: readonly Span[], signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>>
}

export const batchLimit = 4096

export interface Span extends Origin {
  readonly offset: number
  readonly length: number
}

export const maxWindow = 64 * 1024 * 1024
export const smallFileLimit = 64 * 1024

function natural(value: number, label: string) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError('Invalid ' + label + ': ' + value)
}

export function byteLength(count: number, stride: number) {
  natural(count, 'count')
  natural(stride, 'stride')
  const length = count * stride
  if (!Number.isSafeInteger(length)) throw new RangeError('Record length overflow')
  return length
}

export function span(origin: Origin, offset: number, length: number): Span {
  natural(origin.size, 'size')
  natural(offset, 'offset')
  natural(length, 'length')
  if (length > origin.size - offset) {
    throw new RangeError(
      'Truncated input at byte ' + offset + ' (need ' + length + ', size ' + origin.size + ')',
    )
  }
  return Object.freeze({
    token: origin.token,
    version: origin.version,
    size: origin.size,
    offset,
    length,
  })
}

export function subspan(parent: Span, offset: number, length: number): Span {
  span({ ...parent, size: parent.length }, offset, length)
  return span(parent, parent.offset + offset, length)
}

export function assertOrigin(origin: Origin, expected: Origin) {
  if (
    origin.token !== expected.token ||
    origin.version !== expected.version ||
    origin.size !== expected.size
  ) {
    throw new Error('Source version changed. Reopen the file to continue.')
  }
}

function checkWindow(length: number) {
  if (length > maxWindow)
    throw new RangeError('Read exceeds the ' + maxWindow + ' byte window. Read smaller ranges.')
}

type ReadBlock = (
  range: Span,
  signal?: AbortSignal,
) => Promise<{ origin: Origin; bytes: Uint8Array<ArrayBuffer> }>

/** Validate each provider response before publishing any part of it. */
export function byteSource(origin: Origin, readBlock: ReadBlock): ByteSource {
  const { token, version, size } = origin
  natural(size, 'size')
  if (!token || !version) throw new Error('Missing source identity or version')
  const snapshot = { token, version, size }
  return Object.freeze({
    ...snapshot,
    async read(offset: number, length: number, signal?: AbortSignal) {
      signal?.throwIfAborted()
      const range = span(snapshot, offset, length)
      checkWindow(length)
      const block = await readBlock(range, signal)
      signal?.throwIfAborted()
      assertOrigin(block.origin, range)
      if (block.bytes.byteLength !== length)
        throw new Error('Short or oversized read at byte ' + offset)
      return block.bytes
    },
  })
}

export function blobSource(
  blob: Blob,
  token: string = crypto.randomUUID(),
  version: string = crypto.randomUUID(),
): ByteSource {
  // Each File slice may require a separate trip to the browser's file service.
  // Coalesce reads of small immutable inputs within this reader only.
  let small: Promise<Uint8Array<ArrayBuffer>> | undefined
  const source = byteSource({ token, version, size: blob.size }, async (range) => {
    const end = range.offset + range.length
    if (range.length === 0) return { origin: range, bytes: new Uint8Array() }
    if (blob.size <= smallFileLimit) {
      small ??= blob.arrayBuffer().then((buffer) => {
        if (buffer.byteLength !== blob.size) throw new Error('Incomplete file snapshot')
        return new Uint8Array(buffer)
      })
      const input = await small
      return { origin: range, bytes: input.slice(range.offset, end) }
    }
    return {
      origin: range,
      bytes: new Uint8Array(await blob.slice(range.offset, end).arrayBuffer()),
    }
  })
  if (blob.size <= smallFileLimit) return source
  return Object.freeze({
    ...source,
    async readBatch(ranges: readonly Span[], signal?: AbortSignal) {
      signal?.throwIfAborted()
      if (ranges.length > batchLimit) throw new RangeError('Too many input ranges')
      const { snapshot, size } = checkSpans(source, ranges)
      const parts = snapshot.map((r) => blob.slice(r.offset, r.offset + r.length))
      const bytes = await new Blob(parts).arrayBuffer()
      signal?.throwIfAborted()
      if (bytes.byteLength !== size) throw new Error('Incomplete file range batch')
      return new Uint8Array(bytes)
    },
  })
}

export function memorySource(
  input: Uint8Array,
  token: string = crypto.randomUUID(),
  version: string = crypto.randomUUID(),
): ByteSource {
  const bytes = new Uint8Array(input)
  return byteSource({ token, version, size: bytes.length }, async (range) => ({
    origin: range,
    bytes: bytes.slice(range.offset, range.offset + range.length),
  }))
}

function checkSpans(source: ByteSource, ranges: readonly Span[]) {
  // Finish preflight on the entire list before allocating or requesting any data.
  const snapshot = ranges.map((range) => {
    assertOrigin(source, range)
    return span(source, range.offset, range.length)
  })
  const size = snapshot.reduce((total, range) => total + range.length, 0)
  checkWindow(size)
  return { snapshot, size }
}

export async function readSpans(source: ByteSource, ranges: readonly Span[], signal?: AbortSignal) {
  signal?.throwIfAborted()
  const { snapshot, size } = checkSpans(source, ranges)
  if (source.readBatch && snapshot.length > 1 && snapshot.length <= batchLimit) {
    const bytes = await source.readBatch(snapshot, signal)
    signal?.throwIfAborted()
    assertOrigin(source, snapshot[0]!)
    if (bytes.byteLength !== size) throw new Error('Incomplete input range batch')
    return bytes
  }
  const result = new Uint8Array(size)
  let position = 0
  for (const range of snapshot) {
    const bytes = await source.read(range.offset, range.length, signal)
    result.set(bytes, position)
    position += bytes.length
  }
  signal?.throwIfAborted()
  return result
}
