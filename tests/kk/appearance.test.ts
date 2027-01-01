import { expect, it } from 'vitest'
import { readAppearanceLists } from '../../src/formats/kk/appearance'
import { appearanceLists } from '../fixtures/appearance'

it('preserves order and resolves each head and detail against its own source', () => {
  const { base, extra } = appearanceLists()
  const catalog = readAppearanceLists(new Map(base), new Map(extra))
  expect([...catalog.heads.keys()]).toEqual([0, 201, 200])
  expect([...catalog.face.keys()]).toEqual([0, 3, 5, 1, 2, 4])
  expect([...catalog.body.keys()]).toEqual([0, 2, 3, 1])
  expect(catalog.heads.get(200)).toMatchObject({
    label: 'Head 200',
    possess: 2,
    shape: 'Shape200',
    prefab: { archive: 'chara/bo_head_50.unity3d', name: 'Head200' },
    material: { name: 'Face200' },
    preset: 'preset_head_02',
    mask: { name: 'Mask200' },
    main: { name: 'Main200' },
    thumbnail: { archive: 'chara/thumb/bo_head_50.unity3d', name: 'Icon200' },
  })
  expect(catalog.heads.get(0)?.preset).toBe('preset_head_00')
  expect(catalog.face.get(0)?.thumbnail).toEqual(catalog.body.get(0)?.thumbnail)
  expect(catalog.face.get(0)?.maps).toBeNull()
  expect(catalog.body.get(0)?.maps).toEqual({
    normal: { archive: 'chara/mt_body_detail_00.unity3d', name: 'Normal0' },
    line: { archive: 'chara/mt_body_detail_00.unity3d', name: 'Line0' },
  })
})

it('rejects mixed categories, preset mismatches, missing maps and misdirected thumbnails', () => {
  for (const fault of ['preset', 'archive', 'empty', 'missing', 'category'] as const) {
    const { base, extra } = appearanceLists(fault)
    expect(() => readAppearanceLists(new Map(base), new Map(extra)), fault).toThrow()
  }
  const { base, extra } = appearanceLists()
  expect(() => readAppearanceLists(new Map(base), new Map(extra.slice(1)))).toThrow(
    'Missing Maker appearance list',
  )
})
