import { expect, it } from 'vitest'
import { WardrobeIndex } from '../../src/assets/wardrobeIndex'
import { readWardrobePackage } from '../../src/assets/wardrobePackage'
import { readMakerReferences, readWardrobe } from '../../src/formats/kk/wardrobe'
import { wardrobeLinks } from '../../src/formats/kk/wardrobeLinks'
import { memorySource } from '../../src/io/source'
import { sampleOutfit } from '../fixtures/outfit'
import { wardrobeCard, wardrobeCoordinate } from '../fixtures/wardrobe'
import { reference, resolverBytes } from '../fixtures/resolver'
import { clothRow, wardrobeArchive } from '../fixtures/wardrobePackage'
import { archive } from './archive'

const key = { guid: 'sample.fabric', category: 430, slot: 37 }
async function pack(rows = clothRow, guid = key.guid) {
  return readWardrobePackage(memorySource(wardrobeArchive(rows, guid)))
}
function rules(data: string) {
  return readWardrobePackage(
    memorySource(
      archive([
        {
          name: 'manifest.xml',
          bytes: Buffer.from(
            '<manifest schema-ver="1"><guid>rules</guid><migrationInfo>' +
              data +
              '</migrationInfo></manifest>',
          ),
        },
      ]).bytes,
    ),
  )
}

it('links the actual saved field across generations, honoring legacy categories and transient local IDs', async () => {
  const extension = resolverBytes([
    reference({ CategoryNo: undefined, Slot: 16, LocalSlot: 37 }),
    reference({ Property: 'outfit6.ChaFileClothes.ClothesShoesOuter', CategoryNo: 112, Slot: 608 }),
    reference({ Property: 'outfit3.ChaFileClothes.ClothesSailorSubB', CategoryNo: 201, Slot: 0 }),
    reference({ Property: 'outfit4.ChaFileClothes.ClothesBraEmblem2', CategoryNo: 431, Slot: 12 }),
    reference({
      Property: 'outfit1.accessory0.ChaFileAccessory.PartsInfo.id',
      CategoryNo: 121,
      Slot: 65536,
    }),
    reference({ Property: 'outfit1.accessory20.ChaFileAccessory.PartsInfo.id' }),
    reference({ Property: 'outfit.1accessory21.ChaFileAccessory.PartsInfo.id' }),
    reference({ Property: 'ChaFileFace.eyebrowId' }),
  ])
  const source = memorySource(wardrobeCard({ extension, edition: 'KKS', transforms: true }))
  const data = await readWardrobe(source, 'card')
  const resolvers = await readMakerReferences(source, 'card')
  const index = new WardrobeIndex([await pack(clothRow.replace('37,', '16,') + '\n' + clothRow)])
  const results = index.inspect(data, resolvers)
  expect(results).toMatchObject([
    {
      field: { kind: 'pattern', part: 0, outfit: 5, layer: 0, category: 430, saved: 37 },
      resolution: { status: 'registered', candidates: [{ row: { slot: 16 } }] },
    },
    { field: { kind: 'garment', part: 8, category: 112 }, resolution: { status: 'missing' } },
    { field: { kind: 'subpart', part: 1, category: 201 } },
    { field: { kind: 'emblem', part: 2, layer: 1, category: 431 } },
    { field: { kind: 'accessory', part: 0, category: 121 } },
    { status: 'extension' },
    { status: 'extension' },
  ])
  const stale = await readMakerReferences(memorySource(wardrobeCard({ extension })), 'card')
  expect(() => index.inspect(data, stale)).toThrow('Source version')
})

it('rejects duplicate claims, inconsistent scalar values and unrelated or absent outfit fields', async () => {
  const garment = (suffix: string, slot = 7, category = 210) =>
    reference({ Property: 'ChaFileClothes.Clothes' + suffix, Slot: slot, CategoryNo: category })
  const extension = resolverBytes([
    garment('JacketSubA'),
    garment('SailorSubA', 7, 200),
    garment('TopPattern0', 37, 430),
    garment('TopPattern0', 37, 430),
    garment('TopPattern1', 38, 430),
    garment('TopPattern3', 37, 431),
    garment('TopEmblem2', 12, 431),
    garment('Bot', 101, 106),
    reference(),
  ])
  const source = memorySource(sampleOutfit(wardrobeCoordinate(1), extension))
  const links = wardrobeLinks(
    await readWardrobe(source, 'outfit'),
    await readMakerReferences(source, 'outfit'),
  )
  expect(links.map((l) => l.status)).toEqual([
    'conflict',
    'conflict',
    'conflict',
    'conflict',
    'conflict',
    'conflict',
    'unsupported',
    'matched',
    'unsupported',
  ])
})

it('retains row candidates, external dependencies and identity restrictions without numeric fallback', async () => {
  const a = await pack()
  expect(() => new WardrobeIndex([a, a])).toThrow('Duplicate')
  const double = new WardrobeIndex([
    await pack(clothRow + '\n' + clothRow.replace('weave', 'other')),
  ])
  expect(double.resolve(key)).toMatchObject({
    status: 'ambiguous',
    candidates: [{ row: { line: 5 } }, { row: { line: 6 } }],
  })
  expect(double.resolve(key, { path: 'character\\fabric.bundle', name: 'other' })).toMatchObject({
    status: 'registered',
    candidates: [{ row: { line: 6 } }],
  })
  expect(double.resolve({ ...key, category: 431 }).status).toBe('missing')
  expect(double.resolve({ ...key, guid: 'absent' }).status).toBe('missing')
  expect(double.resolve(key, { manifestVersion: '3' }).status).toBe('conflict')
  const blank = await pack(clothRow, '')
  const digest = 'a'.repeat(64)
  const unlabelled = new WardrobeIndex([
    { ...blank, manifest: { ...blank.manifest, package: { ...blank.manifest.package, digest } } },
  ])
  const unknown = { ...key, guid: '' }
  const { token } = blank.manifest.package
  for (const pin of [{}, { token }, { digest }, { token, digest: 'b'.repeat(64) }])
    expect(unlabelled.resolve(unknown, pin).status).toBe('conflict')
  expect(unlabelled.resolve(unknown, { token, digest }).status).toBe('registered')
  for (const rows of [
    clothRow.replace('fabric.bundle', 'other.bundle'),
    clothRow.replace(',weave,', ',,'),
  ]) {
    expect(new WardrobeIndex([await pack(rows)]).resolve(key).status).toBe('unavailable')
  }
  const list = a.lists[0]!
  expect(
    () =>
      new WardrobeIndex([
        { ...a, lists: [{ ...list, record: { ...list.record, version: 'stale' } }] },
      ]),
  ).toThrow('Source version')
})

it('distinguishes missing packages, categories and slots at the end of the migration trail', async () => {
  const lib = new WardrobeIndex([
    await pack(),
    await rules('<info migrationType="MigrateAll" guidOld="former" guidNew="sample.fabric"/>'),
  ])
  expect(lib.resolve({ ...key, guid: 'absent' })).toMatchObject({
    status: 'missing',
    reason: 'package',
  })
  expect(lib.resolve({ ...key, category: 431 })).toMatchObject({
    status: 'missing',
    reason: 'category',
  })
  expect(lib.resolve({ ...key, guid: 'former', slot: 82 })).toMatchObject({
    status: 'missing',
    reason: 'slot',
    migrations: [{ target: { guid: key.guid } }],
  })
})

it('uses exact original identities before explicit migrations, preserves the trail and detects conflicts and cycles', async () => {
  const a = await pack()
  const toCurrent =
    '<info category="mt_pattern" idOld="1" idNew="37" guidOld="old" guidNew="sample.fabric"/>'
  const alias = '<info migrationType="MigrateAll" guidOld="former" guidNew="old"/>'
  const fallback = await rules(
    toCurrent + alias + '<info migrationType="StripAll" guidOld="obsolete"/>',
  )
  const old = { ...key, guid: 'old', slot: 1 }
  const lib = new WardrobeIndex([fallback, a])
  const match = lib.resolve({ ...old, guid: 'former' })
  expect(match.status).toBe('registered')
  expect(match.migrations.map((m) => m.target)).toEqual([old, key])
  expect(lib.resolve({ ...key, guid: 'obsolete' }).status).toBe('missing')
  const exact = new WardrobeIndex([fallback, a, await pack(clothRow.replace('37,', '1,'), 'old')])
  for (const selector of [
    { token: a.manifest.package.token },
    { path: 'other.bundle' },
    { name: 'lost' },
  ])
    expect(exact.resolve(old, selector)).toMatchObject({
      status: 'conflict',
      reason: 'identity',
      migrations: [],
      candidates: [{ source: { guid: 'old' } }],
    })
  expect(exact.resolve(old)).toMatchObject({
    status: 'registered',
    migrations: [],
    candidates: [{ row: { slot: 1 } }],
  })
  const alternate = toCurrent.replace('mt_pattern', '430').replace('idNew="37"', 'idNew="94"')
  const conflict = new WardrobeIndex([a, await rules(toCurrent + alternate)]).resolve(old)
  expect(conflict.status).toBe('conflict')
  expect(conflict.reason).toBe('migration')
  expect(conflict.alternatives).toHaveLength(2)
  const cycle = alias + '<info migrationType="MigrateAll" guidOld="old" guidNew="former"/>'
  expect(new WardrobeIndex([await rules(cycle)]).resolve(old).message).toMatch(/cycle/)
  for (const attr of ['optional="true"', 'categoryNew="co_top"']) {
    const rule = toCurrent.replace('<info ', '<info ' + attr + ' ')
    expect(new WardrobeIndex([a, await rules(rule)]).resolve(old).status).toBe('missing')
  }
})
