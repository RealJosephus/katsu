import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { readMakerBodyAppearance } from '../../src/formats/kk/bodyAppearance'
import { resolverPlugin } from '../../src/formats/kk/resolver'
import { memorySource } from '../../src/io/source'
import { sampleCard } from '../fixtures/kk'

const a = [0.9375, 0.5, 0.75, 0.875],
  b = [0.375, 0.5, 0.25, 0.125]
const appearance = {
  paintId: [202, 7],
  paintColor: [a, b],
  paintLayoutId: [5, 16],
  paintLayout: [b, a],
  sunburnId: 2,
  nipId: 0,
  nipColor: b,
  nipGlossPower: 0.875,
  underhairId: 13,
  underhairColor: a,
  nailGlossPower: 0.5,
}
function card(
  body: Record<string, unknown> = {},
  plugin?: Uint8Array,
  sex: 0 | 1 = 1,
  exType = 0,
  levels = Uint8Array.of(3, 1, 2, 0, 3),
  edition: 'KK' | 'KK SP' | 'KKS' = 'KK',
) {
  const status = encode({ version: '0.0.0', siruLv: levels })
  return memorySource(
    sampleCard(
      edition,
      false,
      status,
      { paintId: [4, 3] },
      { ...appearance, ...body },
      undefined,
      plugin,
      sex,
      { exType },
    ),
  )
}

it('reads body layers independently of face paints and maps four status regions in order', async () => {
  for (const sex of [0, 1] as const)
    for (const edition of ['KK', 'KK SP'] as const) {
      expect(
        await readMakerBodyAppearance(card({}, undefined, sex, 0, undefined, edition)),
      ).toEqual({ ...appearance, sex, liquid: [1, 2, 0, 3] })
    }
})

it('rejects invalid paint pairs, profiles and card data', async () => {
  for (const bad of [
    { version: '1' },
    { paintId: [0] },
    { paintColor: [[1, 0.5, 0.75, 0.875], b] },
    { paintLayoutId: [2, 3, 7] },
    { nipColor: [0, 1, 1] },
    { nailGlossPower: NaN },
    { underhairId: 0x80000000 },
  ]) {
    await expect(readMakerBodyAppearance(card(bad))).rejects.toThrow()
  }
  await expect(readMakerBodyAppearance(card({}, undefined, 0, 1))).rejects.toThrow('profile')
  await expect(
    readMakerBodyAppearance(card({}, undefined, 1, 0, Uint8Array.of(1, 2, 3, 4))),
  ).rejects.toThrow('status')
  await expect(
    readMakerBodyAppearance(card({}, undefined, 1, 0, undefined, 'KKS')),
  ).rejects.toThrow('appearance')
  const ctl = new AbortController()
  ctl.abort()
  await expect(readMakerBodyAppearance(card(), ctl.signal)).rejects.toThrow()
})

it('keeps unresolved body slots out of the stock catalog without blocking face-only overrides', async () => {
  function ref(Property: string, CategoryNo: number) {
    return encode({
      [resolverPlugin]: [
        0,
        { info: [encode({ Property, CategoryNo, Slot: 0, LocalSlot: 130, ModID: 'test' })] },
      ],
    })
  }
  for (const category of [3, 420, 421, 422, 423, 424])
    await expect(readMakerBodyAppearance(card({}, ref('Other', category)))).rejects.toThrow(
      'Unresolved',
    )
  for (const id of ['nipId', 'underhairId', 'sunburnId', 'PaintID1', 'PaintID2', 'PaintLayoutID1'])
    await expect(readMakerBodyAppearance(card({}, ref('ChaFileBody.' + id, 0)))).rejects.toThrow(
      'Unresolved',
    )
  for (const plugin of [
    ref('ChaFileFace.PaintID2', 405),
    ref('detailId', 400),
    ref('outfit0.ChaFileClothes.ClothesTop', 105),
  ])
    expect((await readMakerBodyAppearance(card({}, plugin))).paintId).toEqual([202, 7])
})
