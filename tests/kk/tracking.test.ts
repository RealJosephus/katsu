import { expect, it } from 'vitest'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { makerFields, replaceMakerCard } from '../../src/document/maker'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { Workspace, changes } from '../../src/document/workspace'
import { snapshot } from '../../src/io/patch'
import { trackingCard } from '../fixtures/kk'

const eye = 'status.eyesLook',
  neck = 'status.neckLook'
const eyeRate = 'status.eyesTargetRate',
  neckRate = 'status.neckTargetRate'

function card(overrides: Record<string, unknown> = {}, edition: 'KK' | 'KK SP' | 'KKS' = 'KK') {
  return snapshot(new Blob([trackingCard(overrides, edition)]))
}

const directions = [
  [1, 1, 0],
  [1, 2, 45],
  [1, 3, 90],
  [1, 4, 135],
  [1, 5, 180],
  [1, 6, 225],
  [1, 7, 270],
  [1, 8, 315],
]
for (const edition of ['KK', 'KK SP'] as const) {
  it('round-trips all gaze and head choices and independent amounts in ' + edition, async () => {
    const source = card({}, edition)
    const asset = await inspectFile(source, 'before.png')
    const fields = makerFields(asset)
    expect(fields.get(eye)?.choices).toHaveLength(10)
    expect(fields.get(neck)?.choices).toHaveLength(11)
    expect(fields.get(eye)?.value).toBe(0)
    expect(fields.get(neck)?.value).toBe(0)
    expect(
      await matchesMakerAssembly(source, source, undefined, {
        face: true,
        eyes: true,
        foreground: true,
      }),
    ).toBe(true)
    for (const part of ['eyes', 'neck']) {
      const rows =
        part === 'eyes'
          ? [[1, 0, 0], ...directions, [3, 0, 0]]
          : [[3, 0, 0], [1, 0, 0], ...directions, [2, 0, 0]]
      for (const [id, [pattern, target, angle]] of rows.entries()) {
        const rate = [0, 0.625, 1][id % 3]!
        const expected = card(
          {
            [part + 'LookPtn']: pattern,
            [part + 'TargetType']: target,
            [part + 'TargetAngle']: angle,
            [part + 'TargetRate']: rate,
          },
          edition,
        )
        const edits = [
          { field: 'status.' + part + 'Look', value: id },
          { field: 'status.' + part + 'TargetRate', value: rate },
        ]
        const { copy } = await prepareCopy(source, edits)
        expect(await copy.arrayBuffer()).toEqual(await expected.blob.arrayBuffer())
        await verifyCopy(asset, copy, edits)
        // The current eye and foreground bindings do not move the gaze target.
        expect(
          await matchesMakerAssembly(source, snapshot(copy), undefined, {
            face: true,
            eyes: true,
            foreground: true,
          }),
        ).toBe(false)
      }
    }
  })
}

it('keeps unsupported or inconsistent target tuples opaque without losing the other control', async () => {
  for (const override of [
    { eyesLookPtn: 0 },
    { eyesLookPtn: 2 },
    { eyesTargetType: 9 },
    { eyesTargetAngle: 90 },
    { eyesTargetType: 2, eyesTargetAngle: 45, eyesLookPtn: 3 },
    { eyesTargetAngle: undefined },
    { eyesTargetRange: 0.75 },
    { eyesTargetRate: -0.1 },
    { eyesTargetRate: 1.01 },
    { eyesLookPtn: 0.5 },
    { eyesTargetType: true },
    { eyesTargetAngle: '0' },
  ]) {
    const source = card(override)
    const fields = makerFields(await inspectFile(source, 'odd.png'))
    expect(fields.has(eye)).toBe(false)
    expect(fields.has(eyeRate)).toBe(false)
    expect(fields.get(neck)?.value).toBe(0)
    await expect(prepareCopy(source, [{ field: eye, value: 2 }])).rejects.toThrow()
    const { copy } = await prepareCopy(source, [{ field: neck, value: 10 }])
    expect(await copy.arrayBuffer()).toEqual(
      await card({ ...override, neckLookPtn: 2 }).blob.arrayBuffer(),
    )
  }
  for (const source of [card({ version: '0.0.1' }), card({}, 'KKS')]) {
    const asset = await inspectFile(source, 'unsupported.png')
    expect(asset.fields.filter((f) => [eye, neck, eyeRate, neckRate].includes(f.id))).toHaveLength(
      0,
    )
  }
})

it('rejects invalid look edits and verifies all dependent bytes', async () => {
  const source = card()
  const asset = await inspectFile(source, 'original.png')
  for (const field of [eye, neck, eyeRate, neckRate]) {
    for (const value of [-1, field === eye ? 10 : field === neck ? 11 : 1.1, NaN, Infinity])
      await expect(prepareCopy(source, [{ field, value }])).rejects.toThrow()
  }
  await expect(prepareCopy(source, [{ field: neck, value: 0.5 }])).rejects.toThrow()
  const edits = [{ field: eye, value: 4 }]
  const { copy } = await prepareCopy(source, edits)
  const linked = makerFields(asset).get(eye)!.look!
  for (const k of [linked.targetOffset, linked.angleOffset]) {
    const bytes = new Uint8Array(await copy.arrayBuffer())
    bytes[k] = 0
    await expect(verifyCopy(asset, new Blob([bytes]), edits)).rejects.toThrow()
  }
})

it('preserves active tracking across a Maker replacement and keeps independent file state', async () => {
  const a = await inspectFile(card({ eyesLookPtn: 3, neckTargetRate: 0.25 }), 'one.png')
  const b = await inspectFile(card({ eyesTargetType: 8, eyesTargetAngle: 315 }), 'two.png')
  const w = new Workspace()
  w.add([a])
  const edits = [
    { field: eyeRate, value: 0.375 },
    { field: neck, value: 6 },
  ]
  w.commitFields(edits)
  replaceMakerCard(w, b, w.capture())
  const current = () => Object.fromEntries(changes(w.selected!).map((e) => [e.field, e.value]))
  expect(current()).toEqual({ [eye]: 9, [eyeRate]: 0.375, [neck]: 6, [neckRate]: 0.25 })
  w.undo()
  expect(w.selected?.asset).toBe(a)
  expect(current()).toEqual({ [eyeRate]: 0.375, [neck]: 6 })
  w.redo()
  const { copy } = await prepareCopy(b.source, changes(w.selected!))
  expect(await copy.arrayBuffer()).toEqual(
    await card({
      eyesLookPtn: 3,
      eyesTargetRate: 0.375,
      neckLookPtn: 1,
      neckTargetType: 5,
      neckTargetAngle: 180,
      neckTargetRate: 0.25,
    }).blob.arrayBuffer(),
  )
  expect(makerFields(b).get(eye)?.value).toBe(8)
})

it('requires a selectable eye pattern before mounting live eye materials', async () => {
  for (const eyesPtn of [undefined, 33, 0.5]) {
    const source = card({ eyesPtn })
    expect(await matchesMakerAssembly(source, source, undefined, { face: true })).toBe(true)
    expect(await matchesMakerAssembly(source, source, undefined, { face: true, eyes: true })).toBe(
      false,
    )
    expect(
      await matchesMakerAssembly(source, source, undefined, {
        face: true,
        eyes: true,
        foreground: true,
      }),
    ).toBe(false)
  }
})
