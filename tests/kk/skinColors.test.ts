import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { linearMakerChannel } from '../../src/document/makerColor'
import { bindSkinColors } from '../../src/document/makerSkinColors'
import { Workspace, changes } from '../../src/document/workspace'
import { snapshot } from '../../src/io/patch'
import { sampleCard } from '../fixtures/kk'

const primary = [0.5, 0.375, 0.25, 0.125]
const colors = {
  nailColor: [0.1, 0.2, 0.3, 0.4],
  sunburnColor: [0.875, 0.25, 0.625, 0.375],
  skinSubColor: [0.125, 0.25, 0.375, 0.75],
  skinMainColor: primary,
}
const live = { face: true, eyes: true, skinColors: true }
function card(edition: 'KK' | 'KK SP' | 'KKS', body: Record<string, unknown>) {
  const status = encode(
    { version: '0.0.0', eyesPtn: 0, eyesOpenMax: 0.25, mouthOpenMax: 0.375, eyesBlink: true },
    { forceFloat32: true },
  )
  return snapshot(
    new Blob([
      sampleCard(edition, true, status, colors, { ...body, nested: colors }),
      Uint8Array.of(7, 8, 9),
    ]),
  )
}

for (const edition of ['KK', 'KK SP'] as const) {
  it('edits the four ' + edition + ' body colors without changing other bytes', async () => {
    const source = card(edition, colors)
    const asset = await inspectFile(source, 'source.png')
    const binding = bindSkinColors(asset)
    expect(binding.fields).toHaveLength(16)
    expect(binding.fields[0]?.id).toBe('body.skinMainColor.r')
    const w = new Workspace()
    w.add([asset])
    const before = binding.select(w)
    expect(before.skinMainColor[0]).toBeCloseTo(0.21404114, 6)
    expect(before.skinMainColor[3]).toBe(0.125)
    w.begin('body.skinMainColor.b')
    w.move(0.015625)
    const drag = binding.select(w)
    expect(drag.skinMainColor[2]).toBeCloseTo(0.015625 / 12.92, 8)
    expect(drag.nailColor).toBe(before.nailColor)
    expect(w.revision).toBe(1)
    w.cancel()
    expect(binding.select(w)).toEqual(before)
    const edits = [
      { field: 'body.skinMainColor.r', value: 0.875 },
      { field: 'body.sunburnColor.a', value: 0.25 },
      { field: 'body.nailColor.g', value: 0.5 },
      { field: 'body.skinSubColor.b', value: 0.625 },
    ]
    w.commitFields(edits)
    const after = binding.select(w)
    expect(binding.select(w)).toBe(after)
    expect(after.sunburnColor[3]).toBe(0.25)
    const { copy } = await prepareCopy(source, changes(w.selected!))
    const target = card(edition, {
      nailColor: [0.1, 0.5, 0.3, 0.4],
      sunburnColor: [0.875, 0.25, 0.625, 0.25],
      skinSubColor: [0.125, 0.25, 0.625, 0.75],
      skinMainColor: [0.875, 0.375, 0.25, 0.125],
    })
    expect(await copy.arrayBuffer()).toEqual(await target.blob.arrayBuffer())
    await verifyCopy(asset, copy, edits)
    expect(await matchesMakerAssembly(source, target, undefined, live)).toBe(true)
    for (const partial of [
      { face: true, eyes: true },
      { face: true, skinColors: true },
      { skinColors: true },
    ]) {
      expect(await matchesMakerAssembly(source, target, undefined, partial)).toBe(false)
    }
    const modified = new Uint8Array(await copy.arrayBuffer())
    modified[modified.length - 1] = 11
    expect(
      await matchesMakerAssembly(source, snapshot(new Blob([modified])), undefined, live),
    ).toBe(false)
    w.undo()
    expect(binding.select(w)).toEqual(before)
    w.redo()
    expect(binding.select(w)).toEqual(after)
    w.clear()
    expect(() => binding.select(w)).toThrow('Unbound')
  })
}

it('keeps unsupported and partial skin color groups opaque', async () => {
  for (const source of [
    card('KKS', colors),
    card('KK', { ...colors, skinMainColor: [0.1, 0.2, 0.3] }),
    card('KK', { ...colors, nailColor: [0.25, 0.25, 1, 0.25] }),
    card('KK', { ...colors, sunburnColor: { a: 0.5 } }),
    card('KK', { skinMainColor: primary }),
  ]) {
    const asset = await inspectFile(source, 'source.png')
    expect(asset.fields.filter((f) => f.id.includes('Color.'))).toHaveLength(0)
    await expect(
      prepareCopy(source, [{ field: 'body.skinMainColor.r', value: 0.25 }]),
    ).rejects.toThrow()
    expect(await matchesMakerAssembly(source, source, undefined, live)).toBe(false)
  }
})

it('rounds each stage of the Maker color conversion to single precision', () => {
  expect(linearMakerChannel(0.04045)).toBe(Math.fround(0.003130805))
  expect(linearMakerChannel(0.8)).toBe(Math.fround(0.6038274))
  expect(linearMakerChannel(0.22)).toBe(Math.fround(0.0396819152))
  expect(linearMakerChannel(1.25)).toBe(Math.fround(1.63381183))
})
