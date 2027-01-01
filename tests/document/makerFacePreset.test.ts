import { readFile } from 'node:fs/promises'
import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { inspectFile, prepareCopy } from '../../src/document/files'
import {
  changeMakerHead,
  readMakerFaceFeatures,
  readMakerFaceMakeup,
  resetMakerFace,
} from '../../src/document/makerFacePreset'
import { readFacePresetList, upgradeFacePreset } from '../../src/formats/kk/facePreset'
import { resolverPlugin } from '../../src/formats/kk/resolver'
import { snapshot } from '../../src/io/patch'
import { memorySource } from '../../src/io/source'
import {
  faceArchives,
  faceCard,
  faceListBytes,
  faceRecord,
  presetRecord,
} from '../fixtures/facePreset'
import { wardrobeCard } from '../fixtures/wardrobe'

const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))

it('uses only the active coordinate makeup and never replaces lip lines or moles with it', async () => {
  const face = faceRecord(200, false)
  const read = (coordinateType: number, extension?: Uint8Array) =>
    readMakerFaceMakeup(
      snapshot(
        new Blob([
          wardrobeCard({
            face,
            status: { coordinateType },
            ...(extension && { extension }),
          }),
        ]),
      ),
    )
  const fromFace = await read(5)
  const { version, ...base } = face.baseMakeup
  expect(version).toBe('0.0.0')
  expect(fromFace).toEqual({
    headId: 200,
    coordinate: 5,
    override: false,
    ...base,
    moleId: face.moleId,
    moleColor: face.moleColor,
    moleLayout: face.moleLayout,
    lipLineId: face.lipLineId,
    lipLineColor: face.lipLineColor,
    lipGlossPower: face.lipGlossPower,
  })
  const fromOutfit = await read(2)
  expect(fromOutfit).toEqual({
    ...fromFace,
    coordinate: 2,
    override: true,
    eyeshadowId: 27,
    cheekId: 4,
    lipId: 19,
    paintId: [2, 11],
    eyeshadowColor: [0.125, 0.25, 0.375, 0.5],
    cheekColor: [0.125, 0.25, 0.375, 0.5],
    lipColor: [0.125, 0.25, 0.375, 0.5],
    paintColor: [
      [0.125, 0.25, 0.375, 0.5],
      [0.125, 0.25, 0.375, 0.5],
    ],
    paintLayout: [
      [0.125, 0.25, 0.375, 0.5],
      [0.5, 0.375, 0.25, 0.125],
    ],
  })
  await expect(read(7)).rejects.toThrow('active outfit')
  await expect(read(5, refs('ChaFileBody.PaintID1', 421))).resolves.toEqual(fromFace)
  await expect(read(2, refs('outfit0.ChaFileMakeup.PaintID2', 405))).resolves.toEqual(fromOutfit)
  await expect(read(5, refs('outfit5.ChaFileMakeup.PaintID1', 405))).resolves.toEqual(fromFace)
  await expect(read(2, refs('ChaFileMakeup.lipId', 403))).resolves.toEqual(fromOutfit)
  for (const [field, category] of [
    ['lipId', 403],
    ['cheekId', 402],
    ['eyeshadowId', 401],
    ['PaintID1', 405],
    ['PaintID2', 405],
  ] as const) {
    await expect(read(5, refs('ChaFileMakeup.' + field, 400))).rejects.toThrow('makeup references')
    await expect(read(2, refs('outfit2.Other', category))).rejects.toThrow('makeup references')
    await expect(read(2, extension('outfit2.ChaFileMakeup.' + field))).rejects.toThrow(
      'makeup references',
    )
  }
  for (const [field, category] of [
    ['lipLineId', 404],
    ['moleId', 415],
  ] as const) {
    await expect(read(2, refs('ChaFileFace.' + field, 400))).rejects.toThrow('marking references')
    await expect(read(5, refs('Other', category))).rejects.toThrow('marking references')
  }
})

it('resizes only the selected head ID and its enclosing lengths, independently of face reset', async () => {
  const plugin = extension('outfit0.ChaFileClothes.ClothesTop')
  for (const edition of ['KK', 'KK SP'] as const) {
    let previous = 0
    let source = snapshot(new Blob([faceCard(0, false, edition, plugin)]))
    for (const head of [200, 201, 201, 0, 0, 201, 200, 0]) {
      const step = await changeMakerHead(source, 'sample.png', head)
      expect(step.previous).toBe(previous)
      expect(step.changed).toBe(head !== previous)
      expect(new Uint8Array(await step.asset.source.blob.arrayBuffer())).toEqual(
        faceCard(head, false, edition, plugin),
      )
      const resetCard = await reset(faceCard(head, false, edition, plugin), faceArchives(head))
      expect(resetCard.head).toBe(head)
      previous = head
      source = step.asset.source
    }
  }
})

it('protects unresolved head slots and leaves known unrelated references byte-identical', async () => {
  const change = (card: Uint8Array<ArrayBuffer>, head = 200, signal?: AbortSignal) =>
    changeMakerHead(snapshot(new Blob([card])), 'input.png', head, signal)
  for (const plugin of [
    extension('headId'),
    extension('Unknown'),
    refs('other', 100),
    refs('headId', 400),
    refs('ChaFileFace.headId', 0),
  ]) {
    await expect(change(faceCard(0, false, 'KK', plugin))).rejects.toThrow('references')
  }
  const other = refs('detailId', 400)
  const result = await change(faceCard(0, false, 'KK', other))
  expect(new Uint8Array(await result.asset.source.blob.arrayBuffer())).toEqual(
    faceCard(200, false, 'KK', other),
  )
  await expect(change(faceCard(0, false, 'KKS'))).rejects.toThrow()
  await expect(change(faceCard(500, false))).rejects.toThrow('head ID')
  await expect(change(faceCard(0, false), 1)).rejects.toThrow('head ID')
  await expect(change(faceCard(0, false), 200, AbortSignal.abort())).rejects.toThrow()
})
function refs(property: string, category: number) {
  return encode({
    [resolverPlugin]: [
      0,
      {
        info: [
          encode({
            Property: property,
            CategoryNo: category,
            ModID: 'test',
            Slot: 0,
            LocalSlot: 130,
          }),
        ],
      },
    ],
  })
}

it('reads the staged face as an exact typed record, including non-default colors and teeth', async () => {
  for (const edition of ['KK', 'KK SP'] as const) {
    const source = snapshot(
      new Blob([
        faceCard(0, false, edition, refs('detailId', 400), {
          eyebrowId: 7,
          noseId: 2,
          eyelineUpId: 51,
          eyelineDownId: 21,
          doubleTooth: true,
          eyebrowColor: [0.5, 0.25, 0.125, 0.875],
        }),
      ]),
    )
    const { asset } = await changeMakerHead(source, 'sample.png', 201)
    expect(await readMakerFaceFeatures(asset.source)).toEqual({
      headId: 201,
      eyebrowId: 7,
      noseId: 2,
      eyelineUpId: 51,
      eyelineDownId: 21,
      doubleTooth: true,
      eyebrowColor: [0.5, 0.25, 0.125, 0.875],
      eyelineColor: faceRecord(0, false).eyelineColor,
      whiteId: 4,
      whiteBaseColor: faceRecord(0, false).whiteBaseColor,
      whiteSubColor: faceRecord(0, false).whiteSubColor,
      pupil: faceRecord(0, false).pupil,
      hlUpId: 4,
      hlUpColor: faceRecord(0, false).hlUpColor,
      hlDownId: 4,
      hlDownColor: faceRecord(0, false).hlDownColor,
      eyelineUpWeight: 0.625,
    })
  }
})

it('rejects ambiguous feature references even when only one resolver key matches', async () => {
  const read = (bytes: Uint8Array<ArrayBuffer>, signal?: AbortSignal) =>
    readMakerFaceFeatures(snapshot(new Blob([bytes])), signal)
  for (const [property, category] of [
    ['eyebrowId', 406],
    ['whiteId', 407],
    ['Pupil1', 408],
    ['Pupil2', 408],
    ['PupilGradient1', 409],
    ['PupilGradient2', 409],
    ['hlUpId', 410],
    ['hlDownId', 411],
    ['noseId', 414],
    ['eyelineUpId', 412],
    ['eyelineDownId', 413],
    ['headId', 100],
  ] as const) {
    for (const plugin of [refs('other', category), refs('ChaFileFace.' + property, 400)])
      await expect(read(faceCard(0, false, 'KK', plugin))).rejects.toThrow('references')
  }
  await expect(read(faceCard(0, false, 'KK', extension('Unknown')))).rejects.toThrow('references')
  await expect(
    read(faceCard(0, false, 'KK', undefined, { eyebrowColor: [0.125] })),
  ).rejects.toThrow('color')
  await expect(read(faceCard(0, false, 'KKS'))).rejects.toThrow()
  await expect(read(faceCard(0, false), AbortSignal.abort())).rejects.toThrow()
})

it('preserves independent pupil values and requires two complete records', async () => {
  const [first, second] = faceRecord(0, false).pupil
  const left = { ...first, gradMaskId: 1, gradScale: -0.5 }
  const right = {
    ...second,
    id: 217,
    gradMaskId: 3,
    subColor: [0.25, 0.75, 0.5, 0.375],
    gradBlend: 1.25,
  }
  const read = (pupil: unknown[]) =>
    readMakerFaceFeatures(snapshot(new Blob([faceCard(0, false, 'KK SP', undefined, { pupil })])))
  expect((await read([left, right])).pupil).toEqual([left, right])
  for (const pair of [
    [left],
    [right, left, right],
    [left, { ...right, subColor: [1, 0, 0] }],
    // The fixture encoder writes integral numbers as integers, even in colors.
    [left, { ...right, subColor: [0.25, 0.75, 0.5, 0] }],
    [left, { ...right, extra: 1 }],
  ]) {
    await expect(read(pair)).rejects.toThrow()
  }
})

function extension(property: string) {
  const reference = encode({ Property: property, ModID: 'test', Slot: 0, LocalSlot: 130 })
  return encode({ [resolverPlugin]: [0, { info: [reference] }], vendor: [9, { opaque: true }] })
}

function reset(
  card: Uint8Array<ArrayBuffer>,
  { list, archive } = faceArchives(0),
  signal?: AbortSignal,
) {
  return resetMakerFace(
    snapshot(new Blob([card])),
    'sample.png',
    memorySource(list),
    memorySource(archive),
    decode,
    signal,
  )
}

for (const head of [0, 200, 201]) {
  it('resets the full face for head ' + head + ' without replacing unrelated bytes', async () => {
    const plugin = extension('outfit0.ChaFileClothes.ClothesTop')
    const edition = head === 201 ? 'KK SP' : 'KK'
    const source = faceCard(head, false, edition, plugin)
    const expected = faceCard(head, true, edition, plugin)
    const archives = faceArchives(head)
    const result = await reset(source, archives)
    expect(result.head).toBe(head)
    expect(result.changed).toBe(true)
    expect(result.resetFields).toContain('face.hlUpY')
    expect(result.resetFields).toContain('f51')
    expect(result.resetFields).not.toContain('b0')
    const copy = result.asset.source
    expect(copy.size).toBeGreaterThan(source.length)
    expect(new Uint8Array(await copy.blob.arrayBuffer())).toEqual(expected)
    const repeated = await reset(expected, archives)
    expect(repeated.changed).toBe(false)
    const edited = await prepareCopy(copy, [
      { field: 'f0', value: 0.25 },
      { field: 'body.drawAddLine', value: 0 },
    ])
    const saved = await inspectFile(snapshot(edited.copy), 'again.png')
    expect(saved.fields.find((f) => f.id === 'f0')?.value).toBe(0.25)
    expect(saved.fields.find((f) => f.id === 'body.drawAddLine')?.value).toBe(0)
  })
}

it('rejects stale face references, mismatched resources and unsupported layouts', async () => {
  const card = faceCard(0, false)
  await expect(reset(faceCard(0, false, 'KKS'))).rejects.toThrow()
  await expect(reset(faceCard(0, false, 'KK', extension('ChaFileFace.Head')))).rejects.toThrow(
    'references',
  )
  await expect(reset(faceCard(0, false, 'KK', undefined, { future: 1 }))).rejects.toThrow(
    'Unexpected Maker face field',
  )
  await expect(reset(faceCard(500, false))).rejects.toThrow('No Maker face preset')
  await expect(reset(card, faceArchives(200))).rejects.toThrow('Missing Maker script')
  await expect(reset(card, faceArchives(0, presetRecord(201)))).rejects.toThrow('Mismatched')
  await expect(reset(card, undefined, AbortSignal.abort())).rejects.toThrow()
  expect(() => readFacePresetList(faceListBytes('other.unity3d'))).toThrow('entry')
})

it('refuses malformed nested face data and non-finite legacy values before conversion', () => {
  const preset = presetRecord(0)
  for (const bad of [
    { version: '0.0.2' },
    { shapeValueFace: [0.125] },
    { hlDownX: NaN },
    { hlDownY: Infinity },
    { pupil: [preset.pupil[0]] },
    { baseMakeup: { ...preset.baseMakeup, paintLayout: [[0.5], [0.5]] } },
    { foregroundEyes: 3 },
    { doubleTooth: 1 },
  ]) {
    const bytes = encode({ ...preset, ...bad }, { forceFloat32: true })
    expect(() => upgradeFacePreset(bytes, 0)).toThrow()
  }
})
