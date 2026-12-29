import { crc32, inflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { byteSource, memorySource } from '../../src/io/source'
import { locateZipEntry, readZipDirectory } from '../../src/assets/zip'
import { archive, small, words } from './archive'

describe('ZIP directory windows', () => {
  it('keeps duplicate names and verifies stored and deflated member offsets independently', async () => {
    const first = Buffer.from('one')
    const second = Buffer.from('two'.repeat(100))
    const { bytes, central, trailer } = archive([
      { name: 'items/' },
      { name: 'items/part', bytes: first },
      { name: 'items/part', bytes: second, method: 8 },
    ])
    const source = memorySource(bytes, 'library', 'v1')
    const { entries, directory, zip64 } = await readZipDirectory(source)
    expect(directory).toEqual({
      token: 'library',
      version: 'v1',
      size: bytes.length,
      offset: central,
      length: trailer - central,
    })
    expect(zip64).toBe(false)
    expect(entries.map((e) => e.name)).toEqual(['items/part', 'items/part', 'items/'])
    expect(entries[0]).toMatchObject({ method: 8, size: second.length, checksum: crc32(second) })
    const deflated = await locateZipEntry(source, entries[0]!)
    const stored = await locateZipEntry(source, entries[1]!)
    expect(
      inflateRawSync(await source.read(deflated.payload.offset, deflated.payload.length)),
    ).toEqual(second)
    expect(Buffer.from(await source.read(stored.payload.offset, stored.payload.length))).toEqual(
      first,
    )
    expect(stored.payload.offset + stored.payload.length).toBe(deflated.header.offset)
    await expect(locateZipEntry(source, entries[2]!)).rejects.toThrow(/directory/)
    await expect(locateZipEntry(memorySource(bytes, 'library', 'v2'), entries[0]!)).rejects.toThrow(
      /version changed/,
    )
  })

  it('reads the maximum archive comment and a central record spanning several windows', async () => {
    const comment = Buffer.alloc(65535)
    comment.writeUInt32LE(0x06054b50, comment.length - 22)
    const extra = Buffer.alloc(65535)
    extra.writeUInt16LE(0x7777)
    extra.writeUInt16LE(65531, 2)
    const name = 'x'.repeat(65535)
    const { bytes, central } = archive(
      [
        { name: 'first', bytes: Buffer.alloc(300000) },
        { name, extra, comment },
      ],
      { comment },
    )
    const reads: number[] = []
    let readingDirectory = true
    const source = byteSource(
      { token: 'pages', version: '1', size: bytes.length },
      async (range) => {
        reads.push(range.length)
        if (readingDirectory) expect(range.offset).toBeGreaterThanOrEqual(central)
        return {
          origin: range,
          bytes: new Uint8Array(bytes.subarray(range.offset, range.offset + range.length)),
        }
      },
    )
    const result = await readZipDirectory(source)
    expect(result.comment.length).toBe(65535)
    expect(result.entries.map((e) => e.name)).toEqual([name, 'first'])
    expect(result.entries[0]!.record.length).toBe(46 + 3 * 65535)
    expect(Math.max(...reads)).toBe(65536)
    expect(reads.reduce((sum, n) => sum + n, 0)).toBeLessThan(bytes.length - central + 42)
    readingDirectory = false
    const loc = await locateZipEntry(source, result.entries[0]!)
    expect(loc.header.length).toBe(30 + 65535 * 2)
    expect(Math.max(...reads)).toBe(65536)
  })

  it('distinguishes IBM 437, flagged UTF-8 and Unicode extra fields with valid filename CRCs', async () => {
    const raw = Buffer.from([0x82])
    const alias = Buffer.from('\u661f')
    const extra = Buffer.concat([
      small(0x7075, 5 + alias.length),
      Buffer.of(1),
      words(crc32(raw)),
      alias,
    ])
    const corrupted = Buffer.from(extra)
    corrupted.writeUInt32LE(0, 5)
    const { bytes } = archive([
      { name: raw, extra: corrupted },
      { name: raw, extra },
      { name: '\u661f', flags: 0x800 },
    ])
    const source = memorySource(bytes)
    const { entries } = await readZipDirectory(source)
    expect(entries.map(({ name, encoding }) => [name, encoding])).toEqual([
      ['\u661f', 'utf-8'],
      ['\u661f', 'unicode-path'],
      ['\u00e9', 'cp437'],
    ])
    await locateZipEntry(source, entries[1]!)
    expect(await source.read(entries[1]!.nameBytes.offset, 1)).toEqual(new Uint8Array(raw))
  })

  it('lists unsupported or unsafe members and refuses to expose their payloads', async () => {
    const { bytes } = archive([
      { name: '../parent' },
      { name: 'dir\\..\\other' },
      { name: 'C:/drive' },
      { name: '/absolute' },
      { name: 'bad\0path' },
      { name: 'encrypted', flags: 1 },
      { name: 'unknown', method: 77 },
    ])
    const source = memorySource(bytes)
    const { entries } = await readZipDirectory(source)
    expect(entries).toHaveLength(7)
    expect(entries[0]!.issue).toContain('method 77')
    expect(entries[1]!.issue).toContain('Encrypted')
    for (const entry of entries)
      await expect(locateZipEntry(source, entry)).rejects.toThrow(entry.issue!)
  })

  it('rejects altered central records, misleading counts, overlaps and incomplete trailers', async () => {
    const { bytes, central, trailer } = archive([{ name: 'a' }, { name: 'b' }])
    const invalid = async (offset: number, value: number) => {
      const copy = Buffer.from(bytes)
      copy.writeUInt16LE(value, offset)
      await readZipDirectory(memorySource(copy))
    }
    await expect(invalid(central, 0)).rejects.toThrow(/directory record/)
    await expect(invalid(central + 42, 0)).rejects.toThrow(/Shared/)
    await expect(invalid(central + 42, 2)).rejects.toThrow(/Overlapping/)
    await expect(invalid(central + 30, 128)).rejects.toThrow(/Truncated/)
    await expect(invalid(trailer + 4, 1)).rejects.toThrow(/disk/)
    await expect(invalid(trailer + 8, 3)).rejects.toThrow(/disk/)
    await expect(invalid(trailer + 12, 1)).rejects.toThrow(/trailer/)
    await expect(readZipDirectory(memorySource(bytes.subarray(0, -1)))).rejects.toThrow(/trailer/)
    expect((await readZipDirectory(memorySource(archive([]).bytes))).entries).toEqual([])
  })

  it('cancels a directory scan after the trailer without requesting any member bytes', async () => {
    const { bytes } = archive([{ name: 'entry' }])
    const controller = new AbortController()
    let reads = 0
    const source = byteSource(
      { token: 'cancel', version: '1', size: bytes.length },
      async (range) => {
        reads++
        controller.abort()
        return {
          origin: range,
          bytes: new Uint8Array(bytes.subarray(range.offset, range.offset + range.length)),
        }
      },
    )
    await expect(readZipDirectory(source, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    expect(reads).toBe(1)
  })
})

describe('ZIP64 and local members', () => {
  it('keeps offsets larger than 4 GiB without loading the prefix or truncating to 32 bits', async () => {
    const prefix = 2 ** 32 + 17
    const { bytes, central } = archive(
      [
        { name: 'narrow', bytes: Buffer.from('first') },
        { name: 'wide', wideSizes: true, bytes: Buffer.from('second') },
      ],
      { prefix, zip64: true },
    )
    const source = byteSource(
      { token: 'large', version: '1', size: prefix + bytes.length },
      async (range) => {
        const start = range.offset - prefix
        expect(start).toBeGreaterThanOrEqual(0)
        return { origin: range, bytes: new Uint8Array(bytes.subarray(start, start + range.length)) }
      },
    )
    const directory = await readZipDirectory(source)
    expect(directory.zip64).toBe(true)
    expect(directory.directory.offset).toBe(prefix + central)
    expect(directory.entries[1]!).toMatchObject({ localOffset: prefix, wideSizes: false })
    expect(directory.entries[0]!).toMatchObject({ wideSizes: true, size: 6, packedSize: 6 })
    const location = await locateZipEntry(source, directory.entries[0]!)
    expect(location.payload.offset).toBe(prefix + central - 6)
  })

  it.each([
    ['signed', true, 24],
    ['bare', true, 20],
    ['signed', false, 16],
    ['bare', false, 12],
  ] as const)(
    'checks a %s descriptor with wide sizes %s',
    async (descriptor, wideSizes, length) => {
      const { bytes, central } = archive(
        [
          {
            name: 'data',
            method: 8,
            bytes: Buffer.from('compressed data'),
            descriptor,
            wideSizes,
          },
        ],
        { zip64: wideSizes },
      )
      const source = memorySource(bytes)
      const entry = (await readZipDirectory(source)).entries[0]!
      const loc = await locateZipEntry(source, entry)
      expect(loc.descriptor).toMatchObject({ offset: central - length, length })
      expect(loc.payload.offset + loc.payload.length).toBe(central - length)
      bytes[central - 1] = 1
      const corrupt = memorySource(bytes)
      await expect(
        locateZipEntry(corrupt, (await readZipDirectory(corrupt)).entries[0]!),
      ).rejects.toThrow(/descriptor/)
    },
  )

  it('rejects invalid locators, missing wide fields and unsafe integer conversions', async () => {
    const { bytes, central, trailer } = archive([{ name: 'a', wideSizes: true }], { zip64: true })
    const invalid = async (offset: number, value: bigint) => {
      const copy = Buffer.from(bytes)
      copy.writeBigUInt64LE(value, offset)
      await readZipDirectory(memorySource(copy))
    }
    await expect(invalid(trailer + 56 + 8, 2n ** 53n)).rejects.toThrow(/addressable/)
    await expect(invalid(trailer + 4, 1n)).rejects.toThrow(/ZIP64 trailer/)
    await expect(invalid(trailer + 40, 0n)).rejects.toThrow(/directory bounds/)
    await expect(invalid(central + 51, 2n ** 53n)).rejects.toThrow(/addressable/)
    const missing = Buffer.from(bytes)
    missing.writeUInt16LE(2, central + 47)
    await expect(readZipDirectory(memorySource(missing))).rejects.toThrow(/Missing ZIP64 member/)
  })

  it('refuses mismatched local names, methods, CRCs, lengths and extra fields', async () => {
    const { bytes } = archive([{ name: 'a', bytes: Buffer.of(0x42) }])
    for (const offset of [0, 6, 8, 14, 18, 22, 26, 28, 30]) {
      const copy = Buffer.from(bytes)
      copy[offset] = copy[offset]! + 1
      const source = memorySource(copy)
      const { entries } = await readZipDirectory(source)
      await expect(locateZipEntry(source, entries[0]!)).rejects.toThrow(/ZIP/)
    }
  })
})
