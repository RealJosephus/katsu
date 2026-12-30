import { expect, it } from 'vitest'
import { readSerializedFile } from '../../src/assets/serialized'
import { readSceneAnimation } from '../../src/document/scene'
import { readStudioItemLists, studioItemCatalog } from '../../src/formats/studio/items'
import { memorySource } from '../../src/io/source'
import { sampleStudioWithFolders } from '../fixtures/studio'
import { studioTables, tableId } from '../fixtures/studioTable'

const item = { group: 6, category: 3, number: 982, speed: -0.375 }
const path = 'studio/info/01.unity3d'
const name = 'ItemList_02_01_00'
const row = [
  '982',
  '6',
  '3',
  'Clock',
  'main',
  'props.unity3d',
  'clock',
  'dial',
  'true',
  'false',
  'true',
  'false',
  'true',
  'false',
  'true',
  'False',
]
const rows = [['No'], row]
async function open(tables: Parameters<typeof studioTables>[0]) {
  const source = memorySource(studioTables(tables))
  return readStudioItemLists(source, await readSerializedFile(source))
}

it('links the native object key to a complete table row and stops at the first nonnumeric ID', async () => {
  const { itemIndex, objects } = await readSceneAnimation(
    memorySource(sampleStudioWithFolders([], item)),
  )
  expect(objects.map((o) => [o.key, o.parent])).toEqual([
    [10, null],
    [11, 10],
    [12, 10],
  ])
  expect([...itemIndex]).toEqual([[12, item]])
  const lists = await open([
    { name: 'ItemBoneList_01_00', rows },
    { name, rows: [...rows, ['end'], ['7']] },
  ])
  expect(lists).toHaveLength(1)
  const { resolve, entries } = studioItemCatalog([{ path, lists }])
  expect(entries.size).toBe(1)
  expect(resolve(itemIndex.get(12)!)).toEqual({
    group: 6,
    category: 3,
    number: 982,
    label: 'Clock',
    manifest: 'main',
    bundle: 'props.unity3d',
    asset: 'clock',
    childRoot: 'dial',
    animated: true,
    scalable: false,
    source: path,
    table: name,
    row: 1,
    pathId: tableId + 1n,
    range: lists[0]!.range,
  })
  expect(resolve({ ...item, group: 1 })).toBeUndefined()
  expect(resolve({ ...item, category: 0 })).toBeUndefined()
  expect(resolve({ ...item, number: 12 })).toBeUndefined()
})

it('orders bundles before numeric sheet keys and preserves every shadowed definition', async () => {
  const sheet = (suffix: string, label: string) => ({
    name: 'ItemList_' + suffix,
    rows: [[], row.with(3, label)],
  })
  const first = await open([
    sheet('1_10_0', 'group'),
    sheet('10_2_0', 'version'),
    sheet('2_2_0', 'start'),
    sheet('1_2_3', 'category'),
  ])
  const last = await open([{ name, rows: [...rows, row.with(3, 'last').with(7, '')] }])
  const catalog = studioItemCatalog([
    { path: 'studio/info/02.unity3d', lists: last },
    { path, lists: first },
  ])
  expect(catalog.replaced.map((x) => x.label)).toEqual([
    'start',
    'version',
    'category',
    'group',
    'Clock',
  ])
  expect(catalog.resolve(item)).toMatchObject({ label: 'last', row: 2, childRoot: '' })
  expect(() =>
    studioItemCatalog([
      { path, lists: first },
      { path: path.toUpperCase(), lists: last },
    ]),
  ).toThrow('duplicate')
  expect(() =>
    studioItemCatalog([{ path, lists: [...first, { ...first[0]!, name: 'ItemList_01_010_00' }] }]),
  ).toThrow('Duplicate')
})

it('rejects broken item rows and ambiguous sheets without fabricating a parent', async () => {
  for (const bad of [
    row.with(1, 'x'),
    row.with(2, '1.5'),
    row.with(6, ''),
    row.with(8, '1'),
    row.slice(0, 15),
  ]) {
    await expect(open([{ name, rows: [[], bad] }])).rejects.toThrow('row 1')
  }
  await expect(
    open([
      { name, rows },
      { name, rows },
    ]),
  ).rejects.toThrow('Ambiguous')
  expect(await open([{ name: 'Other', rows }])).toEqual([])
})
