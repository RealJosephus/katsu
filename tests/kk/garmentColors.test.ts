import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { makerExpressionState, makerFields, makerShapeState } from '../../src/document/maker'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { bindGarmentColors, type GarmentSlot } from '../../src/document/makerGarmentColors'
import { Workspace, changes, currentValue } from '../../src/document/workspace'
import { snapshot } from '../../src/io/patch'
import { sampleCard, sampleCoordinate } from '../fixtures/kk'

const group = {
  tiling: [0.25, 0.75],
  pattern: 19,
  patternColor: [0.125, 0.25, 0.375, 0.5],
  baseColor: [0.75, 0.625, 0.875, 0.125],
}

function coordinate(last: unknown = group, version = '0.0.1') {
  const parts = Array.from({ length: 9 }, (_, i) => ({
    colorInfo: [group, group, group, i === 8 ? last : group],
    id: i + 50,
    nested: { colorInfo: [group, group, group, group] },
  }))
  const data = encode({ parts, version }, { forceFloat32: true })
  return sampleCoordinate(false, data)
}

function card(edition: 'KK' | 'KK SP' | 'KKS', outfits: readonly Uint8Array[], selected = 5) {
  const status = encode(
    {
      coordinateType: selected,
      version: '0.0.0',
      eyesPtn: 0,
      eyesOpenMax: 0.25,
      mouthOpenMax: 0.375,
      eyesBlink: true,
    },
    { forceFloat32: true },
  )
  const bytes = sampleCard(edition, false, status, undefined, undefined, outfits)
  return snapshot(new Blob([bytes, Uint8Array.of(17, 9, 23)]))
}

for (const edition of ['KK', 'KK SP'] as const) {
  it(
    'patches independent dye groups and tiling across all seven ' + edition + ' outfits',
    async () => {
      const outfits = Array<Uint8Array>(7).fill(coordinate())
      const source = card(edition, outfits)
      const asset = await inspectFile(source, 'source.png')
      expect(asset.coordinateType).toBe(5)
      const fields = asset.fields.filter((f) => f.id.startsWith('coordinate.'))
      expect(fields).toHaveLength(2520)
      expect(new Set(fields.map((f) => f.offset)).size).toBe(fields.length)
      expect(fields[0]).toMatchObject({
        id: 'coordinate.0.clothes.0.colorInfo.0.baseColor.r',
        value: 0.75,
      })
      expect(fields.at(-1)).toMatchObject({
        id: 'coordinate.6.clothes.8.colorInfo.3.tiling.v',
        value: 0.75,
      })
      const w = new Workspace()
      w.add([asset])
      const expected = outfits.map((_, i) =>
        coordinate({
          ...group,
          baseColor: [0.75, (i + 1) / 16, 0.875, 0.125],
          patternColor: [0.125, 0.25, 0.375, 0.875],
          tiling: [0.625, 0.75],
        }),
      )
      w.commitFields(
        outfits.flatMap((_, i) => {
          const prefix = 'coordinate.' + i + '.clothes.8.colorInfo.3.'
          return [
            { field: prefix + 'baseColor.g', value: (i + 1) / 16 },
            { field: prefix + 'patternColor.a', value: 0.875 },
            { field: prefix + 'tiling.u', value: 0.625 },
          ]
        }),
      )
      const edits = changes(w.selected!)
      expect(edits).toHaveLength(21)
      const { copy } = await prepareCopy(source, edits)
      expect(await copy.arrayBuffer()).toEqual(await card(edition, expected).blob.arrayBuffer())
      await verifyCopy(asset, copy, edits)
      w.undo()
      expect(changes(w.selected!)).toEqual([])
      w.redo()
      expect(changes(w.selected!)).toEqual(edits)
    },
  )
}

it('isolates full outfit edits across duplicate characters, undo and replacement', async () => {
  const outfits = Array<Uint8Array>(7).fill(coordinate())
  const asset = await inspectFile(card('KK', outfits), 'original.png')
  const w = new Workspace()
  w.add([asset])
  const fields = asset.fields.filter((f) => f.id.startsWith('coordinate.'))
  const first = fields[0]!
  const last = fields.at(-1)!
  const dyes = fields.map(({ id }) => ({ field: id, value: 0.0625 }))
  const controls = [
    { field: 'b23', value: 0.375 },
    { field: 'b22', value: 0.625 },
    { field: 'status.eyesBlink', value: 0 },
    { field: 'status.eyesOpenMax', value: 0.875 },
  ]
  w.commitFields([...controls, ...dyes])
  const original = w.selected!
  expect(changes(original)).toHaveLength(2524)
  w.duplicate()
  const revision = w.revision
  expect(() => w.commitFields([...dyes, dyes[0]!])).toThrow('duplicate')
  expect(w.revision).toBe(revision)
  w.commitFields(fields.map(({ id, value }) => ({ field: id, value })))
  const copy = w.selected!
  expect(changes(copy)).toHaveLength(4)
  for (const field of [first, last]) {
    expect(currentValue(original, field)).toBe(0.0625)
    expect(currentValue(copy, field)).toBe(field.value)
  }
  expect(makerShapeState(w).widthLast).toBe(true)
  expect(makerExpressionState(w).eyesLast).toBe(true)
  w.undo()
  expect(currentValue(w.selected!, last)).toBe(0.0625)
  w.redo()
  expect(currentValue(w.selected!, last)).toBe(last.value)
  const replacement = await inspectFile(card('KK SP', outfits), 'replacement.png')
  expect(() => w.replace(replacement, w.capture(), [dyes[0]!, dyes[0]!])).toThrow('duplicate')
  expect(w.selected).toBe(copy)
  w.replace(replacement, w.capture(), [dyes[0]!])
  w.begin(first.id)
  expect(w.preview?.field).toBe(makerFields(replacement).get(first.id))
  expect(w.preview?.field).not.toBe(first)
  expect(w.preview?.value).toBe(0.0625)
  w.cancel()
  w.undo()
  expect(currentValue(w.selected!, first)).toBe(first.value)
})

it('keeps incomplete, mixed and unsupported clothing layouts opaque', async () => {
  const valid = coordinate()
  const truncated = valid.slice()
  new DataView(truncated.buffer).setInt32(0, valid.byteLength, true)
  const sets = Array<Uint8Array>(6).fill(valid)
  for (const source of [
    card('KKS', [...sets, valid]),
    card('KK', sets),
    card('KK', [...sets, coordinate(group, '0.0.2')]),
    card('KK', [...sets, coordinate(null)]),
    card('KK', [...sets, coordinate({ ...group, tiling: [0.25, 1] })]),
    card('KK', [...sets, coordinate({ ...group, patternColor: [0.25, 0.25] })]),
    card('KK', [...sets, truncated]),
  ]) {
    const asset = await inspectFile(source, 'source.png')
    expect(asset.fields.filter((f) => f.id.startsWith('coordinate.'))).toEqual([])
  }
  expect(
    (await inspectFile(card('KK', [...sets, valid], 7), 'other.png')).coordinateType,
  ).toBeUndefined()
})

it('shares dye groups between top subparts and only reuses painted coordinates', async () => {
  const outfits = Array<Uint8Array>(7).fill(coordinate())
  const source = card('KK', outfits)
  const asset = await inspectFile(source, 'source.png')
  const workspace = new Workspace()
  workspace.add([asset])
  const primary = { part: 0, subpart: 0 } as const
  const decoration = { part: 0, subpart: 2 } as const
  const slots = [primary, { part: 0, subpart: 1 }, decoration, { part: 6 }] as const
  const binding = bindGarmentColors(asset, slots)
  expect(binding.fields).toHaveLength(70)
  expect(binding.groups[0]).toEqual(binding.groups[1])
  expect(binding.groups[2]).toEqual([3, 1, 2].map((n) => 'coordinate.5.clothes.0.colorInfo.' + n))
  const initial = binding.select(workspace)
  const key = 'coordinate.5.clothes.0.colorInfo.3'
  const field = key + '.patternColor.a'
  workspace.begin(field)
  workspace.move(0.375)
  const drag = binding.select(workspace)
  expect(drag.get(key)?.patternColor[3]).toBe(0.375)
  expect(drag.get(key)?.color[0]).toBeCloseTo(0.52252155, 6)
  expect(drag.get(key)?.scale).toEqual([0.25, 0.75])
  const common = 'coordinate.5.clothes.0.colorInfo.1'
  expect(drag.get(common)).toBe(initial.get(common))
  workspace.cancel()
  const restored = binding.select(workspace)
  expect(restored).toEqual(initial)
  const edits = [
    { field, value: 0.875 },
    { field: common + '.tiling.v', value: 0.625 },
  ]
  workspace.commitFields(edits)
  const changed = binding.select(workspace)
  expect(changed.get(common)?.scale).toEqual([0.25, 0.625])
  expect(changed.get(key)?.patternColor[3]).toBe(0.875)
  expect(binding.select(workspace)).toBe(changed)
  const saved = snapshot((await prepareCopy(source, changes(workspace.selected!))).copy)
  const matches = (target: typeof saved, garmentColors: readonly GarmentSlot[]) =>
    matchesMakerAssembly(source, target, undefined, { face: true, eyes: true, garmentColors })
  expect(await matches(saved, [decoration])).toBe(true)
  expect(await matches(saved, [primary])).toBe(false)
  expect(await matches(saved, [])).toBe(false)
  expect(await matchesMakerAssembly(source, saved)).toBe(false)
  expect(await matchesMakerAssembly(source, saved, undefined, { garmentColors: slots })).toBe(false)
  expect(
    await matchesMakerAssembly(source, saved, undefined, { face: true, garmentColors: slots }),
  ).toBe(false)
  for (const field of [
    'coordinate.4.clothes.0.colorInfo.3.baseColor.g',
    'coordinate.5.clothes.1.colorInfo.0.baseColor.b',
    'coordinate.5.clothes.6.colorInfo.3.tiling.v',
  ]) {
    const altered = await prepareCopy(source, [...edits, { field, value: 0.375 }])
    expect(await matches(snapshot(altered.copy), slots)).toBe(false)
  }
  expect(await matches(card('KK', outfits, 4), slots)).toBe(false)
  for (const slot of [{ part: -1 }, { part: 9 }, { part: 0.5 }, { part: 2, subpart: 1 }] as const)
    expect(() => bindGarmentColors(asset, [slot])).toThrow('garment slot')
  expect(() => bindGarmentColors(asset, [])).toThrow('coordinate')
  workspace.clear()
  expect(() => binding.select(workspace)).toThrow('Unbound')
})
