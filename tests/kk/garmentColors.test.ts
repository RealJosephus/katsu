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
      const controls = asset.fields.filter((f) => f.id.startsWith('coordinate.'))
      expect(controls).toHaveLength(2520 + 252)
      const fields = controls.filter((f) => f.encoding !== 'garmentPattern')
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

it('resizes outfit IDs, block offsets and the directory without re-encoding neighboring data', async () => {
  const part = 'coordinate.0.clothes.8.colorInfo.3.'
  const field = part + 'pattern'
  const original = coordinate()
  const changed = coordinate({ ...group, pattern: 202, tiling: [0.25, 0.5] })
  const rest = [
    coordinate({ ...group, pattern: 100000001 }),
    ...Array<Uint8Array>(5).fill(original),
  ]
  const size = encode([original, ...rest]).length
  for (const [target, growth] of [
    [65535 - size, 3],
    [65535 - original.length, 3],
    [0, 1],
  ] as const) {
    // The first case widens the Coordinate size in the directory. The second
    // case widens the first outfit's binary header instead.
    const pad = (b: Uint8Array) => Uint8Array.from([...b, ...new Uint8Array(target).fill(0x71)])
    const source = card('KK SP', [pad(original), ...rest])
    const expected = card('KK SP', [pad(changed), ...rest])
    const asset = await inspectFile(source, 'source.png')
    expect(asset.fields.filter((f) => f.encoding === 'garmentPattern')).toHaveLength(251)
    const w = new Workspace()
    w.add([asset])
    w.commitFields([
      { field, value: 202 },
      { field: part + 'tiling.v', value: 0.5 },
    ])
    const edits = changes(w.selected!)
    const { copy } = await prepareCopy(source, edits)
    expect(copy.size - source.size).toBe(growth)
    expect(await copy.arrayBuffer()).toEqual(await expected.blob.arrayBuffer())
    await verifyCopy(asset, copy, edits)
    const restored = await prepareCopy(snapshot(copy), [
      { field, value: 19 },
      { field: part + 'tiling.v', value: 0.75 },
    ])
    expect(await restored.copy.arrayBuffer()).toEqual(await source.blob.arrayBuffer())
    const corrupted = new Blob([copy.slice(0, -1), Uint8Array.of(42)])
    await expect(verifyCopy(asset, corrupted, edits)).rejects.toThrow('Unexpected output')
    expect(
      await matchesMakerAssembly(source, snapshot(copy), undefined, {
        face: true,
        eyes: true,
        garmentColors: [{ part: 8 }],
      }),
    ).toBe(false)
  }
})

it('validates sparse pattern IDs and handles opposite width changes within a card', async () => {
  const short = coordinate()
  const long = coordinate({ ...group, pattern: 200 })
  const tail = Array<Uint8Array>(5).fill(short)
  const source = card('KK', [short, long, ...tail])
  const w = new Workspace()
  const asset = await inspectFile(source, 'source.png')
  w.add([asset])
  const a = 'coordinate.0.clothes.8.colorInfo.3.pattern'
  const b = 'coordinate.1.clothes.8.colorInfo.3.pattern'
  const c = 'coordinate.6.clothes.8.colorInfo.3.pattern'
  for (const value of [-1, 0.5, 40, 127, 199, 203, 256, NaN]) {
    expect(() =>
      w.commitFields([
        { field: a, value: 200 },
        { field: b, value },
      ]),
    ).toThrow()
    await expect(prepareCopy(source, [{ field: b, value }])).rejects.toThrow()
  }
  expect(w.revision).toBe(1)
  w.commitFields([
    { field: a, value: 200 },
    { field: b, value: 19 },
    { field: c, value: 0 },
  ])
  const { copy } = await prepareCopy(source, changes(w.selected!))
  const expected = card('KK', [long, short, ...tail.slice(1), coordinate({ ...group, pattern: 0 })])
  expect(copy.size).toBe(source.size)
  expect(await copy.arrayBuffer()).toEqual(await expected.blob.arrayBuffer())
  w.undo()
  expect(changes(w.selected!)).toEqual([])
  w.redo()
  expect(changes(w.selected!)).toHaveLength(3)
})

it('isolates full outfit edits across duplicate characters, undo and replacement', async () => {
  const outfits = Array<Uint8Array>(7).fill(coordinate())
  const asset = await inspectFile(card('KK', outfits), 'original.png')
  const w = new Workspace()
  w.add([asset])
  const fields = asset.fields.filter(
    (f) => f.id.startsWith('coordinate.') && f.encoding !== 'garmentPattern',
  )
  expect(fields).toHaveLength(2520)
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

it('only reuses resized cards with resolved patterns on the active garment groups', async () => {
  const outfits = Array<Uint8Array>(7).fill(coordinate())
  const source = card('KK', outfits)
  const asset = await inspectFile(source, 'source.png')
  const workspace = new Workspace()
  workspace.add([asset])
  const slots = [
    { part: 0, subpart: 0 },
    { part: 0, subpart: 2 },
  ] as const
  const allowed = [0, 19, 201]
  const binding = bindGarmentColors(asset, slots, new Set(allowed))
  expect(binding.patterns).toHaveLength(4)
  const key = 'coordinate.5.clothes.0.colorInfo.3'
  const field = key + '.pattern'
  const initial = binding.select(workspace)
  expect(initial.get(key)?.patternId).toBe(19)
  workspace.begin(field)
  workspace.move(0)
  expect(binding.select(workspace).get(key)?.patternId).toBe(0)
  workspace.move(200)
  expect(() => binding.select(workspace)).toThrow('Unresolved')
  workspace.cancel()
  expect(binding.select(workspace)).toEqual(initial)
  workspace.commitFields([
    { field, value: 201 },
    { field: key + '.baseColor.r', value: 0.5 },
    { field: 'status.eyesOpenMax', value: 0.125 },
  ])
  const current = binding.select(workspace)
  expect(current.get(key)?.patternId).toBe(201)
  const other = 'coordinate.5.clothes.0.colorInfo.0'
  expect(current.get(other)).toBe(initial.get(other))
  const live = { face: true, eyes: true, garmentColors: slots, garmentPatterns: allowed }
  const create = async () =>
    snapshot((await prepareCopy(source, changes(workspace.selected!))).copy)
  const saved = await create()
  expect(saved.size).toBe(source.size + 1)
  expect(await matchesMakerAssembly(source, saved, undefined, live)).toBe(true)
  expect(await matchesMakerAssembly(saved, source, undefined, live)).toBe(true)
  for (const partial of [
    { face: true, eyes: true, garmentColors: slots },
    { face: true, eyes: true, garmentPatterns: allowed },
    { ...live, garmentPatterns: [0, 19] },
    { ...live, garmentPatterns: [201] },
    { ...live, garmentColors: [slots[0]] },
  ])
    expect(await matchesMakerAssembly(source, saved, undefined, partial)).toBe(false)
  const changedTail = snapshot(new Blob([saved.blob.slice(0, -1), Uint8Array.of(12)]))
  expect(await matchesMakerAssembly(source, changedTail, undefined, live)).toBe(false)
  for (const id of [
    'coordinate.6.clothes.0.colorInfo.3.pattern',
    'coordinate.5.clothes.1.colorInfo.3.pattern',
  ]) {
    workspace.commitFields([{ field: id, value: 201 }])
    expect(await matchesMakerAssembly(source, await create(), undefined, live)).toBe(false)
    workspace.undo()
  }
  workspace.undo()
  expect(binding.select(workspace)).toEqual(initial)
  workspace.redo()
  expect(binding.select(workspace)).toEqual(current)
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
    card('KK', [...sets, coordinate({ ...group, baseColor: [1, 1, 1, 1] })]),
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
