import { expect, it } from 'vitest'
import { readWardrobePackage } from '../../src/assets/wardrobePackage'
import { readWardrobeList } from '../../src/formats/kk/wardrobeList'
import { byteSource, memorySource } from '../../src/io/source'
import { readZipDirectory, locateZipEntry } from '../../src/assets/zip'
import {
  clothRow,
  patternSheet,
  wardrobeArchive,
  wardrobeBundle,
  wardrobeSheet,
} from '../fixtures/wardrobePackage'

it('indexes table and bundle records without opening payloads or guessing thumbnail sources', async () => {
  const name = 'abdata/List/characustom//sub/table.CSV'
  const file = memorySource(
    wardrobeArchive(clothRow + '\n' + clothRow, '', [
      { name, bytes: patternSheet(clothRow, 431) },
      { name: 'abdata/list_T/characustom/table.csv', bytes: patternSheet(clothRow) },
      { name: 'abdata/list/characustom/other.csv', bytes: patternSheet(clothRow, 408) },
    ]),
  )
  const source = byteSource(file, async (range) => {
    expect(range.offset).toBeGreaterThan(300000)
    return { origin: file, bytes: await file.read(range.offset, range.length) }
  })
  const { manifest, lists, issues } = await readWardrobePackage(source)
  expect(manifest.guid).toBe('')
  expect(manifest.version).toBe('2')
  expect(issues).toEqual([])
  // The fixture reverses central directory order relative to local headers.
  expect(lists.map((t) => [t.category, t.ordinal, t.path, t.rows.length])).toEqual([
    [431, 2, name, 1],
    [430, 3, wardrobeSheet, 2],
  ])
  const dir = await readZipDirectory(source)
  await expect(locateZipEntry(source, dir.entries[2]!)).rejects.toThrow('Unsafe')
  expect(lists[0]!.record).toEqual(dir.entries[2]!.record)
  const [a, b] = lists[1]!.rows
  expect(a).toMatchObject({
    line: 5,
    slot: 37,
    name: 'Fabric',
    main: {
      bundle: 'character/fabric.bundle',
      asset: 'weave',
      ordinals: [5],
      member: { ordinal: 5, offset: 0, record: dir.entries[5]!.record },
    },
    thumbnail: { issue: 'Missing wardrobe bundle in package', ordinals: [] },
  })
  expect(b).toEqual({ ...a, line: 6 })
})

it('preserves physical split rules and incomplete UTF-8 bytes from the Mono reader', () => {
  const bytes = Buffer.concat([
    Buffer.from('\ufeff105,1\r9\n dir ,\r\nID,Name,Other \r1,'),
    Buffer.of(0x80, 0xe2, 0x82, 0xe2, 0x82, 0xac),
    Buffer.from(',"a,b",  x \r\n\r\n2,Ignored'),
  ])
  expect(readWardrobeList(bytes)).toMatchObject({
    encoding: 'utf-8-replaced',
    category: 105,
    distribution: 9,
    location: 'dir',
    columns: ['ID', 'Name', 'Other'],
    rows: [{ line: 5, slot: 1, fields: ['1', '\ufffd\ufffd\ufffd\u20ac', '"a', 'b"', '  x'] }],
  })
  const wide = Buffer.from('\ufeff' + patternSheet(clothRow).toString(), 'utf16le')
  const little = readWardrobeList(wide)
  expect(little?.encoding).toBe('utf-16le')
  expect(readWardrobeList(wide.swap16())).toEqual({ ...little, encoding: 'utf-16be' })
})

it('distinguishes malformed lists, duplicate bundles and unusable column or path references', async () => {
  const raw =
    '211\n0\n\nID,Name,MainAB,MainData,ThumbAB,ThumbTex,ThumbTex\n5,Coat,character/fabric.bundle,coat,ui,a,b\n6,Coat,../escape,coat'
  const input = wardrobeArchive(clothRow, 'sample.fabric', [
    { name: wardrobeBundle },
    { name: wardrobeSheet, bytes: Buffer.from(raw) },
    { name: wardrobeSheet, bytes: patternSheet('2147483648,Out') },
    { name: wardrobeSheet, bytes: patternSheet('2.5,Broken') },
    { name: wardrobeSheet, bytes: Buffer.from('105\n0\nx\nID,ID\n1,2') },
  ])
  const { lists, issues } = await readWardrobePackage(memorySource(input))
  expect(issues.map((t) => t.ordinal)).toEqual([0, 1, 2])
  expect(lists[1]!.rows[0]!.main).toMatchObject({
    ordinals: [4, 7],
    issue: 'Ambiguous wardrobe bundle',
  })
  expect(lists[0]!.rows[0]!.thumbnail.issue).toMatch(/Ambiguous/)
  expect(lists[0]!.rows[1]!.main.issue).toMatch(/Invalid/)
  expect(lists[0]!.rows[1]!.main.member).toBeUndefined()
})

it('keeps archive checks for embedded names, storage flags, CRC and cancellation', async () => {
  for (const [suffix, flags, problem] of [
    ['//../a.csv', 0, 'Unsafe'],
    ['/../a.csv', 0, 'Unsafe'],
    ['//a.csv', 1, 'Encrypted'],
  ] as const) {
    const file = memorySource(
      wardrobeArchive(clothRow, 'fabric', [
        { name: 'abdata/list/characustom' + suffix, flags, bytes: patternSheet(clothRow) },
      ]),
    )
    await expect(readWardrobePackage(file)).rejects.toThrow(problem)
  }
  const bytes = wardrobeArchive(clothRow, 'fabric', [
    { name: wardrobeSheet, bytes: patternSheet(clothRow) },
  ])
  const index = bytes.indexOf(clothRow)
  expect(index).toBeGreaterThan(0)
  bytes[index] = 0
  const file = memorySource(bytes)
  await expect(readWardrobePackage(file)).rejects.toThrow('CRC')
  await expect(readWardrobePackage(file, AbortSignal.abort(new Error('Stopped')))).rejects.toThrow(
    'Stopped',
  )
  expect(() => readWardrobeList(patternSheet('1,' + 'x'.repeat(65535)))).toThrow('Oversized')
})
