import { decode, encode, ExtData } from '@msgpack/msgpack'
import { describe, expect, it } from 'vitest'
import { readCard } from '../../src/formats/kk'
import { cardKind } from '../../src/formats/kk/png'
import { sampleCard } from '../fixtures/kk'
import { memorySource } from '../../src/io/source'

interface Entry {
  name: string
  version: string
  pos: number
  size: number
}

// An independent reader for the fixed fixture layout, with standard MessagePack decoding.
function inspect(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const header = 69
  const version = header + 5 + view.getUint8(header + 4)
  const preview = version + 1 + view.getUint8(version)
  const index = preview + 4 + view.getUint32(preview, true)
  const total = index + 4 + view.getUint32(index, true)
  const start = total + 8
  const { lstInfo } = decode(bytes.subarray(index + 4, total)) as { lstInfo: Entry[] }
  const face = start + lstInfo.find((item) => item.name === 'Custom')!.pos
  const body = face + 4 + view.getUint32(face, true)
  const hair = body + 4 + view.getUint32(body, true)
  return { view, header, version, preview, index, total, start, lstInfo, face, body, hair }
}

function join(...parts: Uint8Array[]) {
  return new Uint8Array(Buffer.concat(parts))
}

function size(value: number, width = 4) {
  const data = new Uint8Array(width)
  new DataView(data.buffer).setUint32(0, value, true)
  return data
}

function changeTable(edit: (entries: Entry[]) => void, prefix = new Uint8Array(0)) {
  const bytes = sampleCard()
  const { lstInfo, index, start } = inspect(bytes)
  for (const entry of lstInfo) entry.pos += prefix.length
  edit(lstInfo)
  const table = encode({ lstInfo })
  return join(
    bytes.subarray(0, index),
    size(table.length),
    table,
    size(bytes.length - start + prefix.length, 8),
    prefix,
    bytes.subarray(start),
  )
}

async function parse(bytes: Uint8Array) {
  return readCard(memorySource(bytes))
}

describe('character shape fields', () => {
  it.each(['KK', 'KK SP', 'KKS'] as const)(
    'locates all original %s float payloads',
    async (edition) => {
      const bytes = sampleCard(edition)
      expect(await cardKind(memorySource(bytes))).toBe('character')
      const card = await parse(bytes)
      expect(card.version).toBe(edition + ' 0.0.0')
      expect(card.fields).toHaveLength(96)
      expect(card.fields[0]).toMatchObject({ id: 'b0', label: 'Height', value: 0.5 })
      expect(card.fields[44]).toMatchObject({ id: 'f0', label: 'Face width', value: 0.5 })
      const { face, body, hair, view } = inspect(bytes)
      const values = card.fields.map((field, i) => {
        expect(field.id).toBe(i < 44 ? 'b' + i : 'f' + (i - 44))
        expect(bytes[field.offset - 1]).toBe(0xca)
        const value = Math.fround(i === 0 ? 1.13 : i === 44 ? -0.16 : (i + 1) / 100)
        view.setFloat32(field.offset, value)
        return value
      })
      expect(decode(bytes.subarray(face + 4, body))).toMatchObject({
        shapeValueFace: values.slice(44),
      })
      expect(decode(bytes.subarray(body + 4, hair))).toMatchObject({
        shapeValueBody: values.slice(0, 44),
      })
      expect((await parse(bytes)).fields.map((field) => field.value)).toEqual(values)
    },
  )

  it('skips large unrelated blocks and nested decoys, retaining their original intervals', async () => {
    const decoy = encode({ shapeValueFace: Array(52).fill(-0.25) }, { forceFloat32: true })
    const extra = encode({ unknown: [new ExtData(10, decoy), { shapeValueFace: decoy }] })
    const prefix = new Uint8Array(2 ** 20)
    prefix.set(extra)
    const bytes = changeTable((entries) => {
      entries.push({ name: 'KKEx', version: '3', pos: 0, size: prefix.length })
    }, prefix)
    const { start } = inspect(bytes)
    const source = memorySource(bytes)
    const card = await readCard({
      ...source,
      async read(offset, length, signal) {
        expect(offset + length <= start || offset >= start + prefix.length).toBe(true)
        return source.read(offset, length, signal)
      },
    })
    expect(
      card.fields.every(({ offset, value }) => offset > start + prefix.length && value === 0.5),
    ).toBe(true)
  })

  it('does not use a shape array from a nested or duplicate field', async () => {
    const source = sampleCard()
    const { face, body, start } = inspect(source)
    const original = source.subarray(face + 4, body)
    const decoy = encode({ shapeValueFace: Array(52).fill(-0.25) }, { forceFloat32: true })
    function inject(addition: Uint8Array) {
      const replacement = join(Uint8Array.of(0x83), addition, original.subarray(1))
      const directory = changeTable((entries) => {
        entries[0]!.size += addition.length
        for (const other of entries.slice(1)) other.pos += addition.length
      })
      const { total } = inspect(directory)
      return join(
        directory.subarray(0, total),
        size(source.length - start + addition.length, 8),
        size(replacement.length),
        replacement,
        source.subarray(body),
      )
    }
    const embedded = inject(join(encode('other'), decoy))
    const result = await parse(embedded)
    expect(result.fields[44]!.value).toBe(0.5)
    expect(result.fields[44]!.offset).toBeGreaterThan(inspect(embedded).face + decoy.length)
    await expect(parse(inject(decoy.subarray(1)))).rejects.toThrow(/Duplicate map key/)
  })

  it('keeps a standalone KKEx v2 record outside the block directory', async () => {
    const original = sampleCard()
    const extension = encode({ example: [1, { enabled: true }] })
    const bytes = join(
      original,
      Uint8Array.of(4, 75, 75, 69, 120),
      size(2),
      size(extension.length),
      extension,
    )
    const card = await parse(bytes)
    expect(card.tail).toMatchObject({
      offset: original.length,
      length: bytes.length - original.length,
    })
    await expect(parse(bytes.slice(0, -1))).rejects.toThrow(/KKEx/)
  })

  it('honors cancellation before reading metadata', async () => {
    const signal = AbortSignal.abort()
    await expect(readCard(memorySource(sampleCard()), signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
  })

  it.each([
    [
      'overlap',
      (entries: Entry[]) => {
        entries[1]!.pos--
      },
    ],
    [
      'duplicate',
      (entries: Entry[]) => {
        entries[1]!.name = 'Custom'
      },
    ],
    [
      'negative',
      (entries: Entry[]) => {
        entries[0]!.pos = -1
      },
    ],
    [
      'oversized',
      (entries: Entry[]) => {
        entries[0]!.size = 2 ** 42
      },
    ],
    [
      'unknown layout',
      (entries: Entry[]) => {
        entries[0]!.version = '9.9.9'
      },
    ],
    [
      'missing',
      (entries: Entry[]) => {
        entries[0]!.name = 'Unrelated'
      },
    ],
  ] as const)('rejects a damaged directory (%s)', async (_, edit) => {
    await expect(parse(changeTable(edit))).rejects.toThrow(/byte/)
  })

  it('rejects invalid PNG boundaries, section lengths, counts and payload types', async () => {
    const original = sampleCard()
    const { index, total, header, version, preview, face, body, hair } = inspect(original)
    const first = (await parse(original)).fields[44]!.offset
    const corrupt = [
      [0, 0],
      [8, 0xff],
      [header - 1, 0],
      [header - 12, 4],
      [header, 0],
      [header + 4, 0xff],
      [version + 1, 0x39],
      [preview + 3, 0x80],
      [index + 3, 0x7f],
      [index + 4, 0xdf],
      [total + 7, 0x7f],
      [face + 3, 0xff],
      [body + 3, 0x40],
      [hair + 3, 1],
      [first - 2, 51],
      [first - 1, 0xcb],
    ] as const
    for (const [pos, value] of corrupt) {
      const bad = original.slice()
      bad[pos] = value
      await expect(parse(bad), 'byte ' + pos).rejects.toThrow()
    }
    const bad = original.slice()
    new DataView(bad.buffer).setFloat32(first, Infinity)
    await expect(parse(bad)).rejects.toThrow(/finite/)
    for (const stop of [1, header, total, body, original.length - 1]) {
      await expect(parse(original.slice(0, stop))).rejects.toThrow()
    }
  })
})
