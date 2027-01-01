import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { Workspace, changes } from '../../src/document/workspace'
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
  const status = encode({ coordinateType: selected, version: '0.0.0' })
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
