import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectFile, prepareCopy } from '../../src/document/files'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { bindSkinDetails } from '../../src/document/makerSkinDetails'
import { changes, Workspace } from '../../src/document/workspace'
import { resolverPlugin } from '../../src/formats/kk/resolver'
import { snapshot } from '../../src/io/patch'
import { sampleCard } from '../fixtures/kk'

const lighting = { face: true, eyes: true, skinLighting: true }
const live = { ...lighting, skinDetails: { face: [0, 2, 3, 5, 1, 4], body: [0, 1, 2, 3] } }
function card(
  face: unknown,
  body: unknown,
  edition: 'KK' | 'KK SP' | 'KKS' = 'KK',
  extension?: Uint8Array,
  tail = Uint8Array.of(10, 11),
  version = '0.0.2',
) {
  const status = encode(
    { version: '0.0.0', eyesPtn: 0, eyesOpenMax: 0.25, mouthOpenMax: 0.375, eyesBlink: true },
    { forceFloat32: true },
  )
  const bytes = sampleCard(
    edition,
    true,
    status,
    { version, detailId: face, extra: { detailId: 1 } },
    { drawAddLine: false, detailId: body, extra: { detailId: 0 } },
    undefined,
    extension,
  )
  return snapshot(new Blob([bytes, tail]))
}

for (const edition of ['KK', 'KK SP'] as const) {
  it('round-trips both ' + edition + ' detail IDs independently of list order', async () => {
    const source = card(5, 0, edition)
    const asset = await inspectFile(source, 'source.png')
    const binding = bindSkinDetails(asset)
    const w = new Workspace()
    w.add([asset])
    w.begin('face.detailId')
    w.move(2)
    expect(binding.select(w)).toEqual({ face: 2, body: 0 })
    w.cancel()
    expect(binding.select(w)).toEqual({ face: 5, body: 0 })
    for (const face of live.skinDetails.face)
      for (const body of live.skinDetails.body) {
        w.commitFields([
          { field: 'face.detailId', value: face },
          { field: 'body.detailId', value: body },
        ])
        const { copy } = await prepareCopy(source, changes(w.selected!))
        expect(await copy.arrayBuffer()).toEqual(await card(face, body, edition).blob.arrayBuffer())
        const updated = snapshot(copy)
        expect(await matchesMakerAssembly(source, updated, undefined, live)).toBe(true)
        expect(await matchesMakerAssembly(source, updated, undefined, lighting)).toBe(
          face === 5 && body === 0,
        )
        expect(binding.select(w)).toEqual({ face, body })
      }
    w.undo()
    expect(binding.select(w)).toEqual({ face: 4, body: 2 })
    w.redo()
    expect(binding.select(w)).toEqual({ face: 4, body: 3 })
    const target = snapshot((await prepareCopy(source, changes(w.selected!))).copy)
    w.add([await inspectFile(target, 'copy.png')])
    expect(() => binding.select(w)).toThrow('Unbound')
    expect(bindSkinDetails(w.selected!.asset).select(w)).toEqual({ face: 4, body: 3 })
    for (const opts of [
      { ...live, skinLighting: false },
      { ...lighting, skinDetails: { face: [5], body: [0, 3] } },
      { ...lighting, skinDetails: { face: [4], body: [0, 3] } },
      { ...lighting, skinDetails: { face: [4, 5], body: [3] } },
    ])
      expect(await matchesMakerAssembly(source, target, undefined, opts)).toBe(false)
  })
}

function resolver(categories: (number | undefined)[], property = 'detailId') {
  const info = categories.map((CategoryNo) =>
    encode(
      { Property: property, CategoryNo, Slot: 0, LocalSlot: 1000001, ModID: 'sample' },
      { ignoreUndefined: true },
    ),
  )
  return encode({ [resolverPlugin]: [0, { info }], opaque: [8, { hello: 123 }] })
}
function trailing(data: Uint8Array, version = 2) {
  const tail = new Uint8Array(13 + data.length)
  tail.set([4, 75, 75, 69, 120])
  const view = new DataView(tail.buffer)
  view.setUint32(5, version, true)
  view.setUint32(9, data.length, true)
  tail.set(data, 13)
  return tail
}

it('keeps canonical detail IDs opaque when references collide in one or both containers', async () => {
  for (const [source, ids] of [
    [card(0, 0, 'KK', resolver([400, 400])), ['body.detailId']],
    [card(0, 0, 'KK', undefined, trailing(resolver([420]))), ['face.detailId']],
    [card(0, 0, 'KK', resolver([400]), trailing(resolver([420]))), []],
    [card(0, 0, 'KK', resolver([undefined])), []],
    [card(0, 0, 'KK', resolver([999])), []],
    [card(0, 0, 'KK', resolver([400], 'unexpected')), ['body.detailId']],
    [card(0, 0, 'KK', encode({ [resolverPlugin]: [1, {}] })), []],
    [card(0, 0, 'KK', undefined, trailing(resolver([400]), 9)), []],
    [card(0, 0, 'KK', undefined, trailing(Uint8Array.of(255))), []],
  ] as const) {
    const asset = await inspectFile(source, 'sample.png')
    expect(asset.fields.filter((f) => f.id.endsWith('.detailId')).map((f) => f.id)).toEqual(ids)
    expect(
      asset.sections.some((line) => line.includes('skin detail') || line.includes('Skin detail')),
    ).toBe(true)
    expect(() => bindSkinDetails(asset)).toThrow('Missing')
    expect(await matchesMakerAssembly(source, source, undefined, live)).toBe(false)
    for (const field of ['face.detailId', 'body.detailId']) {
      const edit = prepareCopy(source, [{ field, value: 1 }])
      if (ids.some((id) => id === field)) await edit
      else await expect(edit).rejects.toThrow('Unknown')
    }
    await prepareCopy(source, [{ field: 'body.detailPower', value: 0.25 }])
  }
  const other = resolver([100], 'headId')
  const { copy } = await prepareCopy(card(0, 0, 'KK', other), [
    { field: 'face.detailId', value: 2 },
  ])
  expect(await copy.arrayBuffer()).toEqual(await card(2, 0, 'KK', other).blob.arrayBuffer())
})

it('rejects unknown profiles, noncanonical fields, unavailable IDs and unrelated byte changes', async () => {
  for (const source of [
    card(1, 2, 'KKS'),
    card(null, 0),
    card(6, 0),
    card(-1, 0),
    card(0, 4),
    card(0, 0.5),
    card(0, 0, 'KK', undefined, undefined, '0.0.3'),
  ]) {
    const asset = await inspectFile(source, 'sample.png')
    expect(() => bindSkinDetails(asset)).toThrow()
    expect(await matchesMakerAssembly(source, source, undefined, live)).toBe(false)
  }
  const source = card(0, 0)
  for (const value of [-1, 6, 0.5])
    await expect(prepareCopy(source, [{ field: 'face.detailId', value }])).rejects.toThrow('option')
  await expect(prepareCopy(source, [{ field: 'body.detailId', value: 4 }])).rejects.toThrow(
    'option',
  )
  const other = card(1, 2, 'KK', undefined, Uint8Array.of(11, 10))
  expect(await matchesMakerAssembly(source, other, undefined, live)).toBe(false)
})
