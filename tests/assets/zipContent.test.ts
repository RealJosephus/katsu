import { createHash } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { expect, it, vi } from 'vitest'
import { byteSource, maxWindow, memorySource } from '../../src/io/source'
import { locateZipEntry, readZipDirectory } from '../../src/assets/zip'
import {
  copyZipEntry,
  readZipEntry,
  storedZipRange,
  ZipDeflateUnavailableError,
} from '../../src/assets/zipContent'
import { archive } from './archive'

// Keep the compressed input long enough to cross several read windows.
function content() {
  const bytes = Buffer.alloc(201137)
  let state = 17
  for (let i = 0; i < bytes.length; i++) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    bytes[i] = state >>> 24
  }
  return bytes
}

function sink() {
  const hash = createHash('sha256')
  const status = { bytes: 0, closed: false, aborted: false }
  const stream = new WritableStream<Uint8Array<ArrayBuffer>>({
    write(chunk) {
      status.bytes += chunk.length
      hash.update(chunk)
    },
    close() {
      status.closed = true
    },
    abort() {
      status.aborted = true
    },
  })
  return { stream, hash, status }
}

it.each([0, 8])(
  'streams ZIP method %i sequentially and closes only after CRC verification',
  async (method) => {
    const input = content()
    const { bytes } = archive([
      { name: 'asset', method, bytes: input, descriptor: 'signed', wideSizes: true },
    ])
    const file = memorySource(bytes)
    const entry = (await readZipDirectory(file)).entries[0]!
    const { payload } = await locateZipEntry(file, entry)
    const reads: number[] = []
    let next = payload.offset
    const source = byteSource(file, async (range) => {
      if (range.offset >= payload.offset && range.offset < payload.offset + payload.length) {
        expect(range.offset).toBe(next)
        next += range.length
        reads.push(range.length)
      }
      return { origin: range, bytes: await file.read(range.offset, range.length) }
    })
    const { stream, hash, status } = sink()
    const result = await copyZipEntry(source, entry, stream, { maxBytes: input.length })
    expect(result).toEqual({ size: input.length, checksum: crc32(input) })
    expect(status).toEqual({ bytes: input.length, closed: true, aborted: false })
    expect(hash.digest('hex')).toBe(createHash('sha256').update(input).digest('hex'))
    expect(next).toBe(payload.offset + payload.length)
    expect(Math.max(...reads)).toBe(method === 0 ? 65536 : 16384)
    const bytesRead = await readZipEntry(file, entry)
    expect(Buffer.from(bytesRead).equals(input)).toBe(true)
  },
)

it.each([0, 8])(
  'rejects a wrong checksum even when both ZIP method %i headers agree',
  async (method) => {
    const { bytes, central } = archive([{ name: 'part', method, bytes: Buffer.from('content') }])
    bytes.writeUInt32LE(123, 14)
    bytes.writeUInt32LE(123, central + 16)
    const source = memorySource(bytes)
    const entry = (await readZipDirectory(source)).entries[0]!
    const { stream, status } = sink()
    await expect(copyZipEntry(source, entry, stream, { maxBytes: 7 })).rejects.toThrow(
      /CRC-32 mismatch/,
    )
    expect(status).toMatchObject({ closed: false, aborted: true })
    await expect(readZipEntry(source, entry)).rejects.toThrow(/CRC-32 mismatch/)
  },
)

it('permits direct ranges only in stored members and preserves the physical source offset', async () => {
  const input = Buffer.from('header/body/tail')
  const { bytes } = archive([
    { name: 'packed', method: 8, bytes: input },
    { name: 'raw', bytes: input },
  ])
  const source = memorySource(bytes, 'library', 'v4')
  const [stored, packed] = (await readZipDirectory(source)).entries
  const body = await storedZipRange(source, stored!, 7, 4)
  expect(body).toMatchObject({ token: 'library', version: 'v4', length: 4 })
  expect(new TextDecoder().decode(await source.read(body.offset, body.length))).toBe('body')
  await expect(storedZipRange(source, stored!, input.length, 1)).rejects.toThrow(/Truncated/)
  await expect(storedZipRange(source, packed!, 7, 4)).rejects.toThrow(/sequential/)
})

it.each([4, 8])(
  'rejects output of the wrong length when a DEFLATE header declares %i bytes',
  async (declared) => {
    const { bytes, central } = archive([{ name: 'part', method: 8, bytes: Buffer.from('decoded') }])
    bytes.writeUInt32LE(declared, 22)
    bytes.writeUInt32LE(declared, central + 24)
    const source = memorySource(bytes)
    const entry = (await readZipDirectory(source)).entries[0]!
    const { stream, status } = sink()
    await expect(copyZipEntry(source, entry, stream, { maxBytes: declared })).rejects.toThrow(
      /size/,
    )
    expect(status.bytes).toBeLessThanOrEqual(declared)
    expect(status).toMatchObject({ closed: false, aborted: true })
  },
)

it('rejects an oversized member before attempting to open or allocate the output', async () => {
  const { bytes, central } = archive([{ name: 'oversized', method: 8, bytes: Buffer.of(1) }])
  bytes.writeUInt32LE(maxWindow + 1, 22)
  bytes.writeUInt32LE(maxWindow + 1, central + 24)
  const file = memorySource(bytes)
  const entry = (await readZipDirectory(file)).entries[0]!
  const source = byteSource(file, async () => {
    throw new Error('Unexpected read')
  })
  const { stream, status } = sink()
  await expect(copyZipEntry(source, entry, stream, { maxBytes: maxWindow })).rejects.toThrow(
    /budget/,
  )
  expect(status).toEqual({ bytes: 0, closed: false, aborted: true })
  await expect(readZipEntry(source, entry)).rejects.toThrow(/budget/)
})

it('keeps stored content and compressed metadata accessible when deflate-raw is unavailable', async () => {
  const { bytes } = archive([{ name: 'stored' }, { name: 'packed', method: 8 }])
  const source = memorySource(bytes)
  vi.stubGlobal('DecompressionStream', undefined)
  try {
    const [packed, stored] = (await readZipDirectory(source)).entries
    const { payload } = await locateZipEntry(source, packed!)
    expect(payload.length).toBeGreaterThan(0)
    const { stream, status } = sink()
    await expect(copyZipEntry(source, packed!, stream, { maxBytes: 0 })).rejects.toBeInstanceOf(
      ZipDeflateUnavailableError,
    )
    expect(status).toEqual({ bytes: 0, closed: false, aborted: true })
    expect(await readZipEntry(source, stored!)).toHaveLength(0)
  } finally {
    vi.unstubAllGlobals()
  }
  expect(await readZipEntry(source, (await readZipDirectory(source)).entries[0]!)).toHaveLength(0)
})

it('aborts staging on a malformed raw stream', async () => {
  const { bytes } = archive([{ name: 'part', method: 8, bytes: Buffer.from('body') }])
  bytes[34] = 7 // Reserved DEFLATE block type.
  const source = memorySource(bytes)
  const entry = (await readZipDirectory(source)).entries[0]!
  const { stream, status } = sink()
  await expect(copyZipEntry(source, entry, stream, { maxBytes: 4 })).rejects.toBeDefined()
  expect(status).toMatchObject({ closed: false, aborted: true })
})

it('cancels the sink after an interrupted source read and propagates destination failures', async () => {
  const { bytes } = archive([{ name: 'part', method: 8, bytes: content() }])
  const file = memorySource(bytes)
  const entry = (await readZipDirectory(file)).entries[0]!
  const { payload } = await locateZipEntry(file, entry)
  const controller = new AbortController()
  const source = byteSource(file, async (range) => {
    if (range.offset === payload.offset + 16384) controller.abort(new Error('interrupted'))
    return { origin: range, bytes: await file.read(range.offset, range.length) }
  })
  const { stream, status } = sink()
  await expect(
    copyZipEntry(source, entry, stream, { maxBytes: entry.size, signal: controller.signal }),
  ).rejects.toThrow(/interrupted/)
  expect(status).toMatchObject({ closed: false, aborted: true })
  const full = new WritableStream<Uint8Array<ArrayBuffer>>({
    write() {
      throw new Error('Staging quota exceeded')
    },
  })
  await expect(copyZipEntry(file, entry, full, { maxBytes: entry.size })).rejects.toThrow(/quota/)
})
