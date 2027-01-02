import { expect, it } from 'vitest'
import { readBodyLayerLists, selectBodyLayers } from '../../src/formats/kk/bodyLayers'
import { bodyLayerLists } from '../fixtures/bodyLayers'

function read(fault?: Parameters<typeof bodyLayerLists>[0]) {
  const { base, extra } = bodyLayerLists(fault)
  return readBodyLayerLists(base, extra)
}
const selected = {
  paintId: [202, 7],
  paintLayoutId: [3, 19],
  sunburnId: 8,
  nipId: 0,
  underhairId: 13,
} as const

it('keeps distribution order, resolves both layouts by ID and retains nonempty item zero', () => {
  const lists = read()
  expect([...lists.paint.keys()].slice(-4)).toEqual([0, 202, 201, 200])
  const result = selectBodyLayers(lists, selected)
  expect(result.layouts.map((l) => l.id)).toEqual([3, 19])
  expect(result.layouts[1].center).toEqual([0.25, -0.5, -4])
  expect(result.layouts[1].radius).toEqual([0.125, 0.25, 3])
  expect(result.first).toEqual({ archive: 'chara/mt_body_paint_50.unity3d', name: 'Source_212' })
  expect(result.second?.archive).toBe('chara/mt_body_paint_00.unity3d')
  expect(result.tan?.name).toBe('Source_18')
  expect(result.nipple.name).toBe('Source_10')
  expect(result.underhair?.name).toBe('Source_23')
  expect(
    selectBodyLayers(lists, { ...selected, paintId: [0, 0], sunburnId: 0, underhairId: 0 }),
  ).toMatchObject({ first: null, second: null, tan: null, underhair: null })
  const repeated = selectBodyLayers(lists, { ...selected, paintId: [1, 1] })
  expect(repeated.first).toBe(repeated.second)
})

it('rejects invalid rows, unknown choices and missing layout references', () => {
  for (const fault of ['source', 'empty', 'layout', 'range', 'category'] as const)
    expect(() => read(fault)).toThrow()
  const lists = read()
  expect(() => selectBodyLayers(lists, { ...selected, paintId: [1, 24] })).toThrow('paint')
  expect(() => selectBodyLayers(lists, { ...selected, paintLayoutId: [20, 1] })).toThrow('layout')
  expect(() => selectBodyLayers(lists, { ...selected, nipId: 7 })).toThrow('nipple')
  const { base, extra } = bodyLayerLists()
  expect(() => readBodyLayerLists(base, new Map())).toThrow('layer list')
  base.delete('bodypaint_layout_00')
  expect(() => readBodyLayerLists(base, extra)).toThrow('layouts')
})
