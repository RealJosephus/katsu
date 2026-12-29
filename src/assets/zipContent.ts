import { crc32 } from '../io/crc32'
import { maxWindow, subspan, type ByteSource, type Span } from '../io/source'
import { locateZipEntry, type ZipEntry } from './zip'

export class ZipDeflateUnavailableError extends Error {
  constructor(cause: unknown) {
    super('Raw DEFLATE is unavailable. You can still browse the ZIP directory and stored files.', {
      cause,
    })
    this.name = 'ZipDeflateUnavailableError'
  }
}

function inflater() {
  try {
    return new DecompressionStream('deflate-raw')
  } catch (error) {
    if (
      error instanceof ReferenceError ||
      error instanceof TypeError ||
      (error instanceof DOMException && error.name === 'NotSupportedError')
    )
      throw new ZipDeflateUnavailableError(error)
    throw error
  }
}

/** Return the physical interval for a stored member. A partial read cannot verify its full CRC. */
export async function storedZipRange(
  source: ByteSource,
  entry: ZipEntry,
  offset: number,
  length: number,
  signal?: AbortSignal,
) {
  if (entry.method !== 0) throw new Error('Compressed ZIP members require sequential decoding')
  const { payload } = await locateZipEntry(source, entry, signal)
  return subspan(payload, offset, length)
}

function payloadStream(source: ByteSource, payload: Span, blockSize: number, signal?: AbortSignal) {
  let position = 0
  return new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      async pull(controller) {
        signal?.throwIfAborted()
        if (position < payload.length) {
          const size = Math.min(blockSize, payload.length - position)
          const bytes = await source.read(payload.offset + position, size, signal)
          if (bytes.length !== size) throw new Error('Incomplete ZIP member read')
          position += size
          controller.enqueue(bytes)
        }
        if (position === payload.length) controller.close()
      },
    },
    { highWaterMark: 0 },
  )
}

interface CopyOptions {
  readonly maxBytes: number
  readonly signal?: AbortSignal
}

/**
 * Stream into a staging destination. The sink must publish only on close and
 * discard its staging data on abort. No full-size allocation is needed.
 */
export async function copyZipEntry(
  source: ByteSource,
  entry: ZipEntry,
  destination: WritableStream<Uint8Array<ArrayBuffer>>,
  { maxBytes, signal }: CopyOptions,
) {
  if (destination.locked) throw new Error('ZIP destination is already in use')
  const options = signal ? { signal } : {}
  let input: ReadableStream<Uint8Array<ArrayBuffer>>
  try {
    signal?.throwIfAborted()
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || entry.size > maxBytes)
      throw new RangeError('ZIP member exceeds the output budget: ' + entry.name)
    const { payload } = await locateZipEntry(source, entry, signal)
    if (entry.method === 0) {
      input = payloadStream(source, payload, 65536, signal)
    } else if (entry.method === 8) {
      const decoder = inflater()
      // Bound the amount of compressed input handed to the native decoder at once.
      input = payloadStream(source, payload, 16384, signal).pipeThrough(decoder, options)
    } else {
      throw new Error('Unsupported ZIP compression method ' + entry.method)
    }
  } catch (error) {
    try {
      await destination.abort(error)
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], 'ZIP setup and destination cleanup failed')
    }
    throw error
  }
  let size = 0
  let checksum = 0
  const verify = new TransformStream<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>({
    transform(chunk, controller) {
      if (chunk.length > entry.size - size)
        throw new Error('ZIP output exceeds declared size: ' + entry.name)
      size += chunk.length
      checksum = crc32(chunk, checksum)
      controller.enqueue(chunk)
    },
    flush() {
      signal?.throwIfAborted()
      if (size !== entry.size) throw new Error('ZIP output size mismatch: ' + entry.name)
      if (checksum !== entry.checksum) throw new Error('ZIP CRC-32 mismatch: ' + entry.name)
    },
  })
  await input.pipeThrough(verify, options).pipeTo(destination, options)
  return { size, checksum }
}

/** Materialize one bounded member. Larger files must be streamed to a controlled cache. */
export async function readZipEntry(source: ByteSource, entry: ZipEntry, signal?: AbortSignal) {
  let output: Uint8Array<ArrayBuffer> | undefined
  let size = 0
  const destination = new WritableStream<Uint8Array<ArrayBuffer>>({
    write(chunk) {
      output ??= new Uint8Array(entry.size)
      output.set(chunk, size)
      size += chunk.length
    },
  })
  await copyZipEntry(source, entry, destination, { maxBytes: maxWindow, ...(signal && { signal }) })
  return output ?? new Uint8Array()
}
