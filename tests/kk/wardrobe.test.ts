import { expect, it } from 'vitest'
import { PackedReader } from '../../src/formats/kk/pack'
import { readWardrobe } from '../../src/formats/kk/wardrobe'
import { renameOutfit } from '../../src/formats/outfit'
import { memorySource } from '../../src/io/source'
import { sampleOutfit } from '../fixtures/outfit'
import { wardrobeCard, wardrobeCoordinate } from '../fixtures/wardrobe'

it('preserves independent outfit slots, signed references and extra visibility flags', async () => {
  const bytes = wardrobeCard({ edition: 'KK SP' })
  const source = memorySource(bytes)
  const wardrobe = await readWardrobe(source, 'card')
  if (wardrobe.format !== 'card') throw new Error('Expected character')
  expect(wardrobe.outfits).toHaveLength(7)
  const { coordinateType, clothesState, shoesType, showAccessory } = wardrobe.status
  expect([coordinateType, shoesType]).toEqual([5, 1])
  expect(clothesState).toEqual([0, 1, 2, 3, 0, 1, 2, 3, 0])
  expect(showAccessory).toHaveLength(512)
  expect(showAccessory.slice(-2)).toEqual([false, true])
  for (const [i, outfit] of wardrobe.outfits.entries()) {
    const { range, clothes, accessory, makeup } = outfit
    expect(range).toMatchObject({
      token: source.token,
      version: source.version,
      size: bytes.length,
    })
    expect(bytes.slice(range.offset, range.offset + range.length)).toEqual(wardrobeCoordinate(i))
    expect(clothes.range.offset).toBe(range.offset + 4)
    expect(accessory.range.offset).toBe(clothes.range.offset + clothes.range.length + 4)
    expect(makeup.range.offset).toBe(accessory.range.offset + accessory.range.length + 5)
    expect(makeup.range.offset + makeup.range.length).toBe(range.offset + range.length)
    expect(clothes.parts[8]!.id).toBe(i * 100 + 8)
    expect(clothes.parts[0]!.colorInfo.map((x) => x.pattern)).toEqual([37, 37, 200, 37])
    expect(clothes.subPartsId).toEqual([7, 0, 2147483647])
    expect(clothes.hideShortsOpt).toEqual([true, false])
    expect(accessory.parts).toHaveLength(20)
    expect(accessory.parts[1]).toMatchObject({ type: -1, id: -1 })
    expect(accessory.parts[19]).toMatchObject({ id: 65555, parentKey: 'mount19' })
    expect(accessory.parts[0]!.addMove[1][2]).toEqual([5.25, -5.125, 0.5])
    expect(outfit.enableMakeup).toBe(i % 2 === 0)
    expect(makeup.paintLayout[1]).toEqual([0.5, 0.375, 0.25, 0.125])
  }
  expect(wardrobe.outfits[0]!.clothes.parts[0]).toMatchObject({
    emblemeId2: 12,
    sleevesType: 1,
    hideOpt: [true, false],
  })
  expect(wardrobe.outfits[0]!.accessory.parts[0]!.noShake).toBe(false)
  const older = wardrobe.outfits[1]!
  expect(older.accessory.parts[0]).not.toHaveProperty('noShake')
  for (const key of ['emblemeId2', 'sleevesType', 'hideOpt'])
    expect(older.clothes.parts[0]).not.toHaveProperty(key)
})

it('locates the same saved slots in standalone outfits after a length-changing rename', async () => {
  const bytes = sampleOutfit(wardrobeCoordinate(6))
  const before = await readWardrobe(memorySource(bytes), 'outfit')
  const name = 'New'.repeat(50)
  const after = await readWardrobe(memorySource(renameOutfit(bytes, name)), 'outfit')
  expect(after).toMatchObject({ format: 'outfit', name })
  expect(after).not.toHaveProperty('status')
  expect(after.outfits).toHaveLength(1)
  const record = after.outfits[0]!
  expect(record.range.offset - before.outfits[0]!.range.offset).toBe(145)
  expect(record.clothes.parts).toEqual(before.outfits[0]!.clothes.parts)
  expect(record.accessory.parts).toEqual(before.outfits[0]!.accessory.parts)
  expect(record.makeup.paintColor).toEqual(before.outfits[0]!.makeup.paintColor)
})

it('reads dye transforms by clothing version even after a character edition conversion', async () => {
  for (const edition of ['KKS', 'KK'] as const) {
    for (const count of [4, 7]) {
      const source = memorySource(
        wardrobeCard({
          edition,
          count,
          transforms: true,
          status: { coordinateType: count - 1 },
        }),
      )
      const saved = await readWardrobe(source, 'card')
      if (saved.format !== 'card') throw new Error('Expected character')
      expect(saved.edition).toBe(edition)
      expect(saved.outfits).toHaveLength(count)
      expect(saved.status.coordinateType).toBe(count - 1)
      for (const outfit of saved.outfits) {
        expect(outfit.clothes.version).toBe('0.0.2')
        for (const part of outfit.clothes.parts)
          for (const group of part.colorInfo) {
            expect(group.offset).toEqual([0.125, -0.75])
            expect(group.rotate).toBe(0.375)
          }
      }
    }
  }
  const converted = await readWardrobe(memorySource(wardrobeCard({ edition: 'KKS' })), 'card')
  expect(converted.outfits).toHaveLength(7)
  expect(converted.outfits[0]!.clothes.version).toBe('0.0.1')
  const original = converted.outfits[0]!.clothes.parts[0]!.colorInfo[0]!
  expect(original).not.toHaveProperty('offset')
  expect(original).not.toHaveProperty('rotate')
})

it('rejects malformed or unsupported records without exposing a partial wardrobe', async () => {
  const read = (bytes: Uint8Array) => readWardrobe(memorySource(bytes), 'card')
  const unknown = wardrobeCard({ edition: 'KKS' })
  unknown[Buffer.from(unknown).indexOf('CharaSun') + 5] = 88
  await expect(read(unknown)).rejects.toThrow(/marker/)
  await expect(read(wardrobeCard({ edition: 'KKS', transforms: true, count: 4 }))).rejects.toThrow(
    /active outfit/,
  )
  await expect(read(wardrobeCard({ edition: 'KKS', transforms: true, count: 6 }))).rejects.toThrow(
    /outfit count/,
  )
  for (const status of [
    { coordinateType: 7 },
    { shoesType: 2 },
    { clothesState: new Uint8Array(8) },
    { clothesState: new Uint8Array(9).fill(4) },
    { showAccessory: Array(19).fill(true) },
  ])
    await expect(read(wardrobeCard({ status }))).rejects.toThrow()
  const check = (outfit: Uint8Array) => read(wardrobeCard({ outfit }))
  for (const options of [
    { clothes: { version: '0.0.2' } },
    { transforms: true, clothes: { version: '0.0.1' } },
    { clothes: { version: '0.0.3' } },
    { clothes: { subPartsId: [1, 2] } },
    { item: { id: 2147483648 } },
    { item: { type: -2147483649 } },
    { item: { addMove: [3, 2, []] } },
    { item: { addMove: [2, 3, []] } },
    { item: { parentKey: null } },
    { item: { noShake: 1 } },
    { makeup: { paintId: [] } },
    { makeup: { lipColor: [1, 1, 1, 1] } },
  ])
    await expect(check(wardrobeCoordinate(1, options))).rejects.toThrow()
  const body = wardrobeCoordinate(0)
  await expect(check(body.subarray(0, body.length - 1))).rejects.toThrow(/length/)
  await expect(check(Uint8Array.from([...body, 0]))).rejects.toThrow(/Trailing/)
  const broken = body.slice()
  new DataView(broken.buffer).setInt32(0, -1, true)
  await expect(check(broken)).rejects.toThrow(/length/)
  const stop = AbortSignal.abort()
  await expect(readWardrobe(memorySource(wardrobeCard()), 'card', stop)).rejects.toBe(stop.reason)
})

it('reads signed MessagePack integers without accepting them as block lengths', () => {
  for (const [bytes, value] of [
    [[0xff], -1],
    [[0xd0, 0x80], -128],
    [[0xd1, 0xff, 0], -256],
    [[0xd2, 0x80, 0, 0, 0], -2147483648],
    [[0xd3, 255, 255, 255, 255, 255, 255, 255, 255], -1],
  ] as const) {
    const read = () => new PackedReader(Uint8Array.from(bytes), 3)
    const input = read()
    expect(input.int32()).toBe(value)
    input.finish()
    expect(() => read().natural()).toThrow()
  }
})
