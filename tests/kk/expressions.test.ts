import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { Workspace, changes } from '../../src/document/workspace'
import { makerExpressionState, replaceMakerCard } from '../../src/document/maker'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { snapshot } from '../../src/io/patch'
import { sampleCard } from '../fixtures/kk'

function card(edition: 'KK' | 'KK SP' | 'KKS', changes: Record<string, unknown> = {}) {
  const status = encode(
    {
      version: '0.0.0',
      nested: { eyesBlink: true, eyesOpenMax: 0.625 },
      eyesOpenMax: 0.625,
      eyesBlink: true,
      mouthOpenMax: 0.125,
      eyesPtn: 0,
      ...changes,
    },
    { forceFloat32: true },
  )
  return snapshot(new Blob([sampleCard(edition, true, status), Uint8Array.of(71, 45, 19)]))
}

for (const edition of ['KK', 'KK SP'] as const) {
  it(
    'writes only the three fixed-width ' + edition + ' expression values and reopens them',
    async () => {
      const before = card(edition)
      const edits = [
        { field: 'status.eyesOpenMax', value: 0.682 },
        { field: 'status.eyesBlink', value: 0 },
        { field: 'status.mouthOpenMax', value: 0.247 },
      ]
      const expected = card(edition, { eyesOpenMax: 0.682, eyesBlink: false, mouthOpenMax: 0.247 })
      const { copy } = await prepareCopy(before, edits)
      expect(await copy.arrayBuffer()).toEqual(await expected.blob.arrayBuffer())
      const asset = await inspectFile(before, 'Model.png')
      await verifyCopy(asset, copy, edits)
      expect(await matchesMakerAssembly(before, expected)).toBe(false)
      expect(await matchesMakerAssembly(before, expected, undefined, { face: true })).toBe(true)
      const changedPattern = card(edition, { eyesPtn: 1 })
      expect(await matchesMakerAssembly(before, changedPattern, undefined, { face: true })).toBe(
        false,
      )
      await expect(verifyCopy(asset, changedPattern.blob, [])).rejects.toThrow()
      for (const { field } of edits)
        for (const value of [-0.01, 1.01, NaN]) {
          await expect(prepareCopy(before, [{ field, value }])).rejects.toThrow()
        }
      await expect(
        prepareCopy(before, [{ field: 'status.eyesBlink', value: 0.1 }]),
      ).rejects.toThrow()
    },
  )
}

it('keeps unverified editions, version skew and partial control sets opaque', async () => {
  for (const source of [
    card('KKS'),
    card('KK', { version: '0.0.1' }),
    card('KK', { eyesBlink: 1 }),
    card('KK', { eyesOpenMax: 0 }),
    card('KK', { mouthOpenMax: -0.1 }),
  ]) {
    const asset = await inspectFile(source, 'Model.png')
    expect(asset.fields.filter((f) => f.id.startsWith('status.'))).toEqual([])
    expect(await matchesMakerAssembly(source, source, undefined, { face: true })).toBe(false)
    await expect(prepareCopy(source, [{ field: 'status.eyesBlink', value: 1 }])).rejects.toThrow()
  }
})

const defaults = {
  tongueState: 0,
  eyebrowPtn: 0,
  mouthPtn: 0,
  other: { tongueState: 1, mouthPtn: 21 },
}
const lick = { ...defaults, tongueState: 1, eyebrowPtn: 16, mouthPtn: 21 }

for (const edition of ['KK', 'KK SP'] as const) {
  it('updates the linked tongue byte in either direction for ' + edition, async () => {
    const source = card(edition, defaults)
    const active = card(edition, lick)
    const end = card(edition, { ...defaults, eyebrowPtn: 16, mouthPtn: 39 })
    const edits = [
      { field: 'status.eyebrowPtn', value: 16 },
      { field: 'status.mouthPtn', value: 21 },
    ]
    for (const [from, to, requested] of [
      [source, active, edits],
      [active, end, [{ field: 'status.mouthPtn', value: 39 }]],
      [end, source, edits.map(({ field }) => ({ field, value: 0 }))],
    ] as const) {
      const { copy } = await prepareCopy(from, requested)
      expect(await copy.arrayBuffer()).toEqual(await to.blob.arrayBuffer())
      const asset = await inspectFile(from, 'card.png')
      await verifyCopy(asset, copy, requested)
      expect(await matchesMakerAssembly(from, to, undefined, { face: true })).toBe(true)
      expect(await matchesMakerAssembly(from, to)).toBe(false)
    }
    const torn = card(edition, { ...lick, tongueState: 0 })
    expect(await matchesMakerAssembly(source, torn, undefined, { face: true })).toBe(false)
    await expect(
      verifyCopy(await inspectFile(source, 'card.png'), torn.blob, edits),
    ).rejects.toThrow()
    for (const [field, count] of [
      ['status.eyebrowPtn', 17],
      ['status.mouthPtn', 40],
    ] as const) {
      for (const value of [-1, 0.5, count, 256])
        await expect(prepareCopy(source, [{ field, value }])).rejects.toThrow()
    }
    await expect(prepareCopy(source, [{ field: 'status.tongueState', value: 1 }])).rejects.toThrow()
  })
}

it('does not interpret unsupported pattern IDs or independent tongue data', async () => {
  for (const source of [
    card('KKS', defaults),
    card('KK', { ...defaults, version: '0.0.1' }),
    card('KK', { eyesPtn: 33 }),
    card('KK', { eyesPtn: 0.5 }),
    card('KK', { eyesPtn: -1 }),
    card('KK', { eyesPtn: 128 }),
  ]) {
    const asset = await inspectFile(source, 'card.png')
    expect(asset.fields.filter((f) => f.encoding === 'fixint')).toEqual([])
    await expect(prepareCopy(source, [{ field: 'status.eyesPtn', value: 1 }])).rejects.toThrow()
  }
  for (const changes of [
    { ...defaults, eyebrowPtn: 17, mouthPtn: 40 },
    { ...defaults, eyebrowPtn: 0.5, tongueState: 2 },
    { mouthPtn: 0 },
    { mouthPtn: 21, tongueState: 0 },
    { mouthPtn: 0, tongueState: false },
  ]) {
    for (const eyesPtn of [0, 33]) {
      const asset = await inspectFile(card('KK', { ...changes, eyesPtn }), 'card.png')
      expect(
        asset.fields.filter((f) => f.encoding === 'fixint').map((f) => [f.id, f.value]),
      ).toEqual(eyesPtn === 0 ? [['status.eyesPtn', 0]] : [])
    }
  }
})

it('retains the active patterns on Maker replacement and keeps a mouth change atomic', async () => {
  const w = new Workspace()
  const original = await inspectFile(card('KK', defaults), 'original.png')
  w.add([original])
  w.commitFields([{ field: 'status.mouthPtn', value: 21 }])
  expect(makerExpressionState(w)).toMatchObject({ mouthPattern: 21, browPattern: 0 })
  expect(changes(w.selected!)).toEqual([{ field: 'status.mouthPtn', value: 21 }])
  w.undo()
  expect(makerExpressionState(w).mouthPattern).toBe(0)
  w.redo()
  const next = await inspectFile(card('KK', { ...defaults, eyebrowPtn: 11 }), 'next.png')
  replaceMakerCard(w, next, w.capture())
  expect(makerExpressionState(w)).toMatchObject({ mouthPattern: 21, browPattern: 0 })
  const partial = await inspectFile(card('KK', { ...defaults, tongueState: 2 }), 'partial.png')
  expect(() => replaceMakerCard(w, partial, w.capture())).toThrow()
  expect(w.selected!.asset).toBe(next)
  w.undo()
  expect(w.selected!.asset).toBe(original)
  expect(makerExpressionState(w).mouthPattern).toBe(21)
})

for (const edition of ['KK', 'KK SP'] as const) {
  it(
    'writes the selected ' + edition + ' eye ID independently of its shared morph target',
    async () => {
      for (const [a, b] of [
        [0, 21],
        [21, 23],
        [23, 24],
        [24, 25],
        [25, 32],
        [32, 0],
      ] as const) {
        const before = card(edition, { ...lick, eyesPtn: a })
        const expected = card(edition, { ...lick, eyesPtn: b })
        const asset = await inspectFile(before, 'card.png')
        const edits = [{ field: 'status.eyesPtn', value: b }]
        const { copy } = await prepareCopy(before, edits)
        expect(await copy.arrayBuffer()).toEqual(await expected.blob.arrayBuffer())
        await verifyCopy(asset, copy, edits)
        expect(
          await matchesMakerAssembly(before, expected, undefined, { face: false, eyes: true }),
        ).toBe(false)
        expect(await matchesMakerAssembly(before, expected, undefined, { face: true })).toBe(false)
        expect(
          await matchesMakerAssembly(before, expected, undefined, { face: true, eyes: true }),
        ).toBe(true)
      }
      for (const value of [-1, 0.5, 33, 128, NaN])
        await expect(
          prepareCopy(card(edition), [{ field: 'status.eyesPtn', value }]),
        ).rejects.toThrow()
    },
  )
}

it('retains the active eye ID on Maker replacement and restores it through history', async () => {
  const w = new Workspace()
  const first = await inspectFile(card('KK', defaults), 'first.png')
  const next = await inspectFile(card('KK', { ...defaults, eyesPtn: 32 }), 'next.png')
  w.add([first])
  w.commitFields([{ field: 'status.eyesPtn', value: 25 }])
  replaceMakerCard(w, next, w.capture())
  expect(makerExpressionState(w).eyePattern).toBe(25)
  expect(changes(w.selected!)).toEqual([{ field: 'status.eyesPtn', value: 25 }])
  w.undo()
  expect(w.selected!.asset).toBe(first)
  expect(makerExpressionState(w).eyePattern).toBe(25)
  w.undo()
  expect(makerExpressionState(w).eyePattern).toBe(0)
  w.redo()
  w.redo()
  expect(w.selected!.asset).toBe(next)
  expect(makerExpressionState(w).eyePattern).toBe(25)
})
