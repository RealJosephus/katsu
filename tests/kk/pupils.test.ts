import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { makerFields } from '../../src/document/maker'
import { bindPupilControls } from '../../src/document/makerPupils'
import { Workspace } from '../../src/document/workspace'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { pupilKeys } from '../../src/formats/kk/labels'
import { snapshot } from '../../src/io/patch'
import { sampleCard } from '../fixtures/kk'

const original = { pupilX: 0.125, pupilWidth: 0.25, pupilHeight: 0.75, pupilY: 0.5 }
const full = { ...original, hlDownY: 0.375, hlUpY: 0.625 }
const live = { face: true, eyes: true, pupils: true }

function card(
  edition: 'KK' | 'KK SP' | 'KKS',
  face: Record<string, unknown>,
  shake: unknown = false,
) {
  const status = encode(
    {
      version: '0.0.0',
      eyesYure: shake,
      eyesPtn: 0,
      eyesOpenMax: 0.5,
      mouthOpenMax: 0.25,
      eyesBlink: true,
    },
    { forceFloat32: true },
  )
  return snapshot(
    new Blob([sampleCard(edition, true, status, { ...face, extra: full }), Uint8Array.of(9, 8, 7)]),
  )
}

for (const edition of ['KK', 'KK SP'] as const) {
  it('patches ' + edition + ' pupil and highlight floats independently of key order', async () => {
    const source = card(edition, full)
    const asset = await inspectFile(source, 'source.png')
    expect(asset.eyesShaking).toBe(false)
    const fields = makerFields(asset)
    expect(pupilKeys.map((key) => fields.get(key)?.value)).toEqual([
      0.625, 0.375, 0.125, 0.5, 0.25, 0.75,
    ])
    const edits = pupilKeys.map((field, i) => ({ field, value: (i * 4 - 5) / 8 }))
    const target = card(edition, {
      ...full,
      hlUpY: -0.625,
      hlDownY: -0.125,
      pupilX: 0.375,
      pupilY: 0.875,
      pupilWidth: 1.375,
      pupilHeight: 1.875,
    })
    const { copy } = await prepareCopy(source, edits)
    expect(await copy.arrayBuffer()).toEqual(await target.blob.arrayBuffer())
    await verifyCopy(asset, copy, edits)
    expect(await matchesMakerAssembly(source, target, undefined, live)).toBe(true)
    expect(await matchesMakerAssembly(source, target, undefined, { face: true, eyes: true })).toBe(
      false,
    )
    expect(
      await matchesMakerAssembly(source, target, undefined, { face: true, pupils: true }),
    ).toBe(false)
    const changed = new Uint8Array(await copy.arrayBuffer())
    changed[changed.length - 1] = 1
    expect(await matchesMakerAssembly(source, snapshot(new Blob([changed])), undefined, live)).toBe(
      false,
    )
  })
}

it('keeps the original four-float layout without fabricating highlight fields', async () => {
  const face = { version: '0.0.1', ...original }
  const source = card('KK', face)
  const fields = makerFields(await inspectFile(source, 'source.png'))
  expect(pupilKeys.filter((key) => fields.has(key))).toEqual(pupilKeys.slice(2))
  const { copy } = await prepareCopy(source, [{ field: 'face.pupilY', value: -0.25 }])
  expect(await copy.arrayBuffer()).toEqual(
    await card('KK', { ...face, pupilY: -0.25 }).blob.arrayBuffer(),
  )
  await expect(prepareCopy(source, [{ field: 'face.hlUpY', value: 0 }])).rejects.toThrow()
  expect(await matchesMakerAssembly(source, source, undefined, live)).toBe(false)
})

it('preserves partial, non-float and unsupported layouts as opaque data', async () => {
  for (const source of [
    card('KKS', full),
    card('KK', original),
    card('KK', { ...full, pupilX: 1 }),
    card('KK', { version: '0.0.3', ...full }),
  ]) {
    const asset = await inspectFile(source, 'source.png')
    expect(asset.fields.filter((f) => pupilKeys.some((key) => f.id === key))).toEqual([])
    await expect(prepareCopy(source, [{ field: 'face.pupilHeight', value: 0 }])).rejects.toThrow()
  }
})

it('requires a verified stationary pupil state before reusing a live assembly', async () => {
  for (const shake of [true, 0, null]) {
    const source = card('KK', full, shake)
    const asset = await inspectFile(source, 'source.png')
    expect(asset.eyesShaking).toBe(shake === true ? true : undefined)
    expect(() => bindPupilControls(asset, [0, 1])).toThrow()
    expect(await matchesMakerAssembly(source, source, undefined, live)).toBe(false)
  }
})

for (const edition of ['KK', 'KK SP'] as const) {
  it(
    'admits only a verified ' + edition + ' shake flag difference for a clocked assembly',
    async () => {
      const before = card(edition, full)
      const on = card(edition, full, true)
      const animated = { ...live, shaking: true }
      expect(await matchesMakerAssembly(before, on, undefined, live)).toBe(false)
      expect(await matchesMakerAssembly(before, on, undefined, animated)).toBe(true)
      expect(await matchesMakerAssembly(on, before, undefined, animated)).toBe(true)
      expect(await matchesMakerAssembly(on, on, undefined, { ...animated, pupils: false })).toBe(
        false,
      )
      for (const flag of [0, null, '1']) {
        const bad = card(edition, full, flag)
        expect(await matchesMakerAssembly(bad, bad, undefined, animated)).toBe(false)
        const asset = await inspectFile(bad, 'bad.png')
        expect(() => bindPupilControls(asset, [0, 1], true)).toThrow()
      }
      const { copy } = await prepareCopy(on, [{ field: 'face.hlUpY', value: 0.75 }])
      const asset = await inspectFile(snapshot(copy), 'edited.png')
      expect(asset.eyesShaking).toBe(true)
      expect(await matchesMakerAssembly(before, asset.source, undefined, animated)).toBe(true)
      const bytes = new Uint8Array(await copy.arrayBuffer())
      bytes[bytes.length - 1] = 0
      expect(
        await matchesMakerAssembly(before, snapshot(new Blob([bytes])), undefined, animated),
      ).toBe(false)
    },
  )
}

it('keeps animated highlights across edits and resets their state on actor changes', async () => {
  const asset = await inspectFile(card('KK', full, true), 'live.png')
  const workspace = new Workspace()
  workspace.add([asset])
  const clock = bindPupilControls(asset, [0, 1], true)
  const rates = { left: 0.375, right: -0.625, vertical: 0.125 }
  const revision = workspace.revision
  expect(clock.shaking).toBe(true)
  expect(() => clock.select(workspace, rates)).toThrow(/clock/)
  const a = clock.select(workspace, rates, 0.125)
  const b = clock.select(workspace, rates, 0.01)
  expect(b).toBe(a)
  const c = clock.select(workspace, rates, 0.01)
  expect(c).not.toBe(a)
  for (const [slot, eye] of c) {
    expect(eye.base).toEqual(a.get(slot)!.base)
    expect(eye.lower.slice(0, 2)).toEqual(eye.upper.slice(0, 2))
  }
  expect(workspace.revision).toBe(revision)
  workspace.begin('face.hlUpY')
  workspace.move(0.25)
  const d = clock.select(workspace, rates, 0.01)
  for (const [slot, eye] of d) {
    expect(eye.lower).toEqual(c.get(slot)!.lower)
    expect(eye.upper).not.toEqual(c.get(slot)!.upper)
  }
  workspace.cancel()
  workspace.duplicate()
  expect(clock.select(workspace, rates, 0)).toEqual(a)
})

it('binds per-side transforms to previews, history and the current eye rates', async () => {
  const asset = await inspectFile(card('KK', full), 'eyes.png')
  const workspace = new Workspace()
  workspace.add([asset])
  expect(() => bindPupilControls(asset, [2, 2])).toThrow()
  const binding = bindPupilControls(asset, [7, 3])
  const rates = { left: 0.1, right: 0.4, vertical: 0 }
  const select = () => binding.select(workspace, rates)
  const before = select()
  expect(select()).toBe(before)
  expect([...before.keys()]).toEqual([7, 3])
  expect(before.get(7)!.base[2]).not.toBe(before.get(3)!.base[2])
  workspace.begin('f33')
  workspace.move(1)
  const tilted = select()
  expect(tilted.get(7)!.rotation).toBe(Math.fround(-0.02))
  expect(tilted.get(3)!.rotation).toBe(Math.fround(0.02))
  expect(tilted.get(7)!.upper).toEqual(before.get(7)!.upper)
  workspace.cancel()
  expect(select()).toEqual(before)
  workspace.begin('face.hlUpY')
  workspace.move(0)
  const drag = select()
  for (const [slot, eye] of drag) {
    expect(eye.base).toEqual(before.get(slot)!.base)
    expect(eye.lower).toEqual(before.get(slot)!.lower)
    expect(eye.upper).not.toEqual(before.get(slot)!.upper)
  }
  workspace.finish()
  expect(select()).toBe(drag)
  workspace.undo()
  expect(select()).toEqual(before)
  workspace.redo()
  expect(select()).toEqual(drag)
  rates.right = -0.8
  expect(select().get(7)).toEqual(drag.get(7))
  expect(select().get(3)).not.toEqual(drag.get(3))
  workspace.clear()
  expect(select).toThrow('Unbound')
})
