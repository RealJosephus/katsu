import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { makerFields, replaceMakerCard } from '../../src/document/maker'
import { bindForegroundControls } from '../../src/document/makerForeground'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { Workspace, changes } from '../../src/document/workspace'
import { snapshot } from '../../src/io/patch'
import { sampleCard } from '../fixtures/kk'

const eyes = 'face.foregroundEyes'
const brow = 'face.foregroundEyebrow'
function card(edition: 'KK' | 'KK SP' | 'KKS', face: Record<string, unknown>) {
  const status = encode(
    {
      version: '0.0.0',
      eyesBlink: true,
      eyesOpenMax: 0.75,
      mouthOpenMax: 0.25,
      eyesPtn: 27,
      foregroundEyes: 1,
    },
    { forceFloat32: true },
  )
  const bytes = sampleCard(edition, true, status, {
    nested: { foregroundEyes: 2, foregroundEyebrow: 2 },
    ...face,
  })
  return snapshot(new Blob([bytes, Uint8Array.of(71, 45, 19)]))
}

for (const edition of ['KK', 'KK SP'] as const) {
  it(
    'round-trips both foreground overrides without changing other ' + edition + ' properties',
    async () => {
      const source = card(edition, { foregroundEyes: 0, foregroundEyebrow: 2 })
      const asset = await inspectFile(source, 'source.png')
      const fields = makerFields(asset)
      expect(fields.get(eyes)).toMatchObject({
        value: 0,
        encoding: 'fixint',
        choices: ['Use configuration', 'Off', 'On'],
      })
      expect(fields.get(brow)?.value).toBe(2)
      for (const e of [0, 1, 2])
        for (const b of [0, 1, 2]) {
          const expected = card(edition, { foregroundEyes: e, foregroundEyebrow: b })
          const edits = [
            { field: eyes, value: e },
            { field: brow, value: b },
          ]
          const { copy } = await prepareCopy(source, edits)
          expect(await copy.arrayBuffer()).toEqual(await expected.blob.arrayBuffer())
          await verifyCopy(asset, copy, edits)
          expect(
            await matchesMakerAssembly(source, expected, undefined, { face: true, eyes: true }),
          ).toBe(e === 0 && b === 2)
          expect(
            await matchesMakerAssembly(source, expected, undefined, {
              face: true,
              eyes: true,
              foreground: true,
            }),
          ).toBe(true)
        }
      for (const value of [-1, 0.5, 3, 128, NaN]) {
        await expect(prepareCopy(source, [{ field: eyes, value }])).rejects.toThrow()
      }
    },
  )
}

it('preserves the original face version and layout when editing older KK cards', async () => {
  const original = { version: '0.0.1', foregroundEyes: 1, foregroundEyebrow: 2 }
  const source = card('KK', original)
  const expected = card('KK', { ...original, foregroundEyes: 2, foregroundEyebrow: 0 })
  const edits = [
    { field: eyes, value: 2 },
    { field: brow, value: 0 },
  ]
  const { copy } = await prepareCopy(source, edits)
  expect(await copy.arrayBuffer()).toEqual(await expected.blob.arrayBuffer())
  await verifyCopy(await inspectFile(source, 'old.png'), copy, edits)
})

it('leaves other editions, unsupported layouts, missing keys and nonstandard encodings untouched', async () => {
  const valid = { foregroundEyes: 0, foregroundEyebrow: 2 }
  for (const source of [
    card('KKS', { ...valid, version: '0.0.2' }),
    card('KK', { ...valid, version: '0.0.3' }),
    card('KK', {}),
    card('KK', { foregroundEyes: 3, foregroundEyebrow: true }),
    card('KK', { foregroundEyes: 0.25, foregroundEyebrow: -1 }),
  ]) {
    const asset = await inspectFile(source, 'unknown.png')
    expect(asset.fields.filter((f) => f.id.startsWith('face.foreground'))).toEqual([])
    await expect(prepareCopy(source, [{ field: brow, value: 1 }])).rejects.toThrow()
  }
  const odd = card('KK', { foregroundEyes: 3, foregroundEyebrow: 1 })
  const { copy } = await prepareCopy(odd, [{ field: brow, value: 2 }])
  expect(await copy.arrayBuffer()).toEqual(
    await card('KK', { foregroundEyes: 3, foregroundEyebrow: 2 }).blob.arrayBuffer(),
  )
})

it('keeps foreground settings on their own card through replacement, undo and redo', async () => {
  const w = new Workspace()
  const a = await inspectFile(card('KK', { foregroundEyes: 0, foregroundEyebrow: 0 }), 'first.png')
  const b = await inspectFile(card('KK', { foregroundEyes: 2, foregroundEyebrow: 1 }), 'next.png')
  const edits = [
    { field: eyes, value: 1 },
    { field: brow, value: 2 },
  ]
  w.add([a])
  w.commitFields(edits)
  replaceMakerCard(w, b, w.capture())
  expect(w.selected!.asset).toBe(b)
  expect(changes(w.selected!)).toEqual([])
  w.undo()
  expect(changes(w.selected!)).toEqual(edits)
  w.undo()
  expect(changes(w.selected!)).toEqual([])
  w.redo()
  expect(changes(w.selected!)).toEqual(edits)
})

it('restores material switches with the edit history of each instance', async () => {
  const w = new Workspace()
  const asset = await inspectFile(
    card('KK', { foregroundEyes: 2, foregroundEyebrow: 0 }),
    'head.png',
  )
  const binding = bindForegroundControls(asset, { eyes: false, brows: false })
  const pattern = (id: number) => ({
    id,
    morph: 0,
    showBase: false,
    showIris: false,
    special: {
      slot: 2,
      texture: { name: 'mark' + id, archive: 'eyes' },
      tiles: [1, 1, 1],
      sizeWidth: 0,
      sizeSpeed: 0,
      angleSpeed: 0,
      sway: 0,
    },
  })
  w.add([asset])
  const first = w.selected!.id
  const on = binding.select(w, pattern(27))
  expect(on).toMatchObject({ eyes: true, brows: false, special: true })
  w.commitFields([{ field: 'status.eyesPtn', value: 28 }])
  const swapped = binding.select(w, pattern(28))
  expect(swapped.special).toBe(false)
  w.undo()
  expect(binding.select(w, pattern(27))).toBe(on)
  w.redo()
  expect(binding.select(w, pattern(28))).toBe(swapped)
  w.duplicate()
  expect(binding.select(w, pattern(28))).toBe(swapped)
  w.begin(eyes)
  w.move(1)
  expect(binding.select(w, pattern(28)).eyes).toBe(false)
  w.cancel()
  expect(binding.select(w, pattern(28))).toBe(swapped)
  for (const value of [1, 2]) {
    w.commitFields([{ field: eyes, value }])
    expect(binding.select(w, pattern(28)).special).toBe(value === 2)
  }
  w.select(first)
  expect(binding.select(w, pattern(28))).toBe(swapped)
  w.clear()
  expect(() => binding.select(w, pattern(28))).toThrow('Unbound')
})

it('only reuses complete live assemblies with proven edits', async () => {
  const source = card('KK', { foregroundEyes: 0, foregroundEyebrow: 2 })
  const other = card('KK', { foregroundEyes: 1, foregroundEyebrow: 0 })
  const bytes = new Uint8Array(await other.blob.arrayBuffer())
  bytes[bytes.length - 1] = 0
  expect(
    await matchesMakerAssembly(source, snapshot(new Blob([bytes])), undefined, {
      face: true,
      eyes: true,
      foreground: true,
    }),
  ).toBe(false)
  expect(
    await matchesMakerAssembly(source, other, undefined, {
      face: true,
      eyes: false,
      foreground: true,
    }),
  ).toBe(false)
  const missing = card('KK', { foregroundEyes: 1 })
  expect(
    await matchesMakerAssembly(missing, missing, undefined, {
      face: true,
      eyes: true,
      foreground: true,
    }),
  ).toBe(false)
  const asset = await inspectFile(missing, 'partial.png')
  expect(() => bindForegroundControls(asset, null)).toThrow('Missing')
})
