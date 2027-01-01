import { readFile } from 'node:fs/promises'
import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { inspectFile, prepareCopy } from '../../src/document/files'
import { resetMakerFace } from '../../src/document/makerFacePreset'
import { readFacePresetList, upgradeFacePreset } from '../../src/formats/kk/facePreset'
import { resolverPlugin } from '../../src/formats/kk/resolver'
import { snapshot } from '../../src/io/patch'
import { memorySource } from '../../src/io/source'
import { faceArchives, faceCard, faceListBytes, presetRecord } from '../fixtures/facePreset'

const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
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
