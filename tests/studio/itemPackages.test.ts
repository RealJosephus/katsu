import { expect, it } from 'vitest'
import { readStudioItemPackage, studioItemResolver } from '../../src/formats/studio/itemPackages'
import { studioItemCatalog } from '../../src/formats/studio/items'
import { studioItemBoneCatalog } from '../../src/formats/studio/itemBones'
import { byteSource, memorySource, span } from '../../src/io/source'
import { archive } from '../assets/archive'

const props = 'abdata/packs/props.unity3d'
const sheet = 'abdata/studio/info/vendor/ItemList_sample.csv'
const manifest = {
  name: 'manifest.xml',
  bytes: Buffer.from(
    '<manifest schema-ver="1"><guid>test.prop</guid><version>2</version></manifest>',
  ),
}
const row =
  '43,7,2,Desk,,packs/props.unity3d,desk,Hook,FALSE,FALSE,FALSE,FALSE,FALSE,FALSE,FALSE,TRUE'
const reference = {
  guid: 'test.prop',
  slot: 43,
  key: 9,
  order: 1,
  localSlot: 110043,
  resolveItem: false,
  group: 0,
  category: 0,
}
const refs = new Map([[9, reference]])

it('matches generated item bone lists by original category and enforces the package snapshot', async () => {
  const { bytes } = archive([
    manifest,
    { name: props, bytes: Buffer.of(1) },
    { name: sheet, bytes: Buffer.from('No\n' + row) },
    {
      name: 'abdata/studio/info/vendor/ItemBoneList_07_02_generated.csv',
      bytes: Buffer.from('No\n43,Axis,Hook,,'),
    },
  ])
  const source = memorySource(bytes)
  expect((await readStudioItemPackage(source)).bones).toEqual([])
  const pkg = await readStudioItemPackage(source, undefined, true)
  const resolve = studioItemBoneCatalog([], [pkg])
  const entry = pkg.entries[0]!
  expect(resolve(entry)?.names).toEqual(['Axis', 'Hook'])
  expect(resolve({ ...entry, category: 1 })).toBeUndefined()
  expect(resolve({ ...entry, guid: 'other' })).toBeUndefined()
  expect(() => resolve({ ...entry, record: { ...entry.record, version: 'changed' } })).toThrow(
    'Source version',
  )
  expect(() => studioItemBoneCatalog([], [pkg, pkg])).toThrow('Ambiguous')
})
const item = { number: 43, group: 7, category: 2, speed: 1 }
function pack(lines: string, paths = [props]) {
  const body = Buffer.concat([Buffer.of(0x88, 0x0d), Buffer.from(lines)])
  const data = archive([
    ...paths.map((name) => ({ name, bytes: Buffer.alloc(300000) })),
    manifest,
    { name: sheet, method: 8, bytes: body },
    { name: 'elsewhere/ItemList_extra.csv', bytes: body },
  ])
  return memorySource(data.bytes)
}

it('reads compressed item lists without decoding bundles, handles two headers and prefers the original GUID and slot', async () => {
  const file = pack('Number,Group\r\n' + row + '\r\n\r\n' + row)
  const source = byteSource(file, async (range) => {
    expect(range.offset).toBeGreaterThan(300000)
    return { origin: file, bytes: await file.read(range.offset, range.length) }
  })
  const pkg = await readStudioItemPackage(source)
  expect(pkg.entries).toHaveLength(1)
  const entry = pkg.entries[0]!
  expect(entry).toMatchObject({
    guid: 'test.prop',
    manifestVersion: '2',
    number: 43,
    table: sheet,
    row: 2,
    // The fixture reverses central records. The first local member is listed last.
    member: { ordinal: 3, offset: 0 },
    animated: false,
    scalable: true,
  })
  const record = entry.member!.record
  const central = Buffer.from(await file.read(record.offset, record.length))
  expect(central.readUInt32LE(0)).toBe(0x02014b50)
  expect(central.readUInt32LE(42)).toBe(entry.member!.offset)
  expect(central.toString('utf8', 46, 46 + central.readUInt16LE(28))).toBe(props)
  const base = studioItemCatalog([
    {
      path: 'studio/info/00.unity3d',
      lists: [
        {
          name: 'ItemList_00_00_00',
          range: span(file, 0, 4),
          pathId: 1n,
          entries: [{ ...entry, label: 'Base desk' }],
        },
      ],
    },
  ])
  const resolve = studioItemResolver(base, [pkg])
  expect(resolve(9, item, refs)).toMatchObject({
    status: 'package',
    definition: { label: 'Desk', childRoot: 'Hook' },
  })
  expect(resolve(8, item, refs)).toMatchObject({
    status: 'base',
    definition: { label: 'Base desk' },
  })
  expect(resolve(9, item, null)).toMatchObject({ status: 'unbound' })
  expect(studioItemResolver(base, [])(9, item, refs)).toMatchObject({
    reason: 'Missing Studio item package',
  })
  expect(studioItemResolver(base, [pkg, pkg])(9, item, refs)).toMatchObject({
    reason: 'Ambiguous Studio item package',
  })
  expect(resolve(9, { ...item, number: reference.localSlot }, refs)).toMatchObject({
    reason: 'Mismatched Studio reference',
  })
  expect(resolve(9, { ...item, category: 6 }, refs)).toMatchObject({
    reason: 'Missing Studio package item',
  })
})

it('rejects duplicate slots, unavailable bundles, damaged rows and cancellation', async () => {
  const base = studioItemCatalog([])
  const resolve = async (source: ReturnType<typeof pack>) =>
    studioItemResolver(base, [await readStudioItemPackage(source)])(9, item, refs)
  await expect(resolve(pack(row + '\n' + row))).resolves.toMatchObject({
    reason: 'Ambiguous Studio package item',
  })
  await expect(resolve(pack(row, []))).resolves.toMatchObject({
    reason: 'Missing Studio item bundle',
  })
  await expect(resolve(pack(row, [props, props]))).resolves.toMatchObject({
    reason: 'Ambiguous Studio item bundle',
  })
  await expect(readStudioItemPackage(pack(row + '\n43,7'))).rejects.toThrow('row 2')
  await expect(
    readStudioItemPackage(pack(row), AbortSignal.abort(new Error('Cancelled'))),
  ).rejects.toThrow('Cancelled')
})
