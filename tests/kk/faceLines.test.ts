import { expect, it } from 'vitest'
import { readFaceLineLists, selectFaceLines } from '../../src/formats/kk/faceLines'
import { faceLineLists } from '../fixtures/appearance'

const selected = { headId: 0, eyebrowId: 1, noseId: 4, eyelineUpId: 7, eyelineDownId: 21 }

it('retains the source order and distinguishes the two empty face line choices', () => {
  const lists = readFaceLineLists(faceLineLists(), faceLineLists(true))
  expect([...lists.nose.keys()]).toEqual([4, 3, 2, 1, 0, 201, 200])
  expect([...lists.upper.keys()][0]).toBe(52)
  expect(lists.lower.get(21)?.thumbnail).toEqual(lists.nose.get(4)?.thumbnail)
  expect(selectFaceLines(lists, selected)).toEqual({
    eyebrow: { archive: 'chara/mt_eyebrow_00.unity3d', name: 'Main_1' },
    nose: null,
    upper: { archive: 'chara/mt_eyeline_up_00.unity3d', name: 'Main_7' },
    shadow: { archive: 'chara/mt_eyeline_up_00.unity3d', name: 'Shade_7' },
    lower: { archive: 'chara/mt_eyeline_down_00.unity3d', name: 'Main_21' },
  })
})

it.each([200, 201])('uses the additional maps only for eye lines on head %i', (headId) => {
  const lists = readFaceLineLists(faceLineLists(), faceLineLists(true))
  const refs = selectFaceLines(lists, { ...selected, headId, noseId: 2 })
  expect(refs).toEqual({
    eyebrow: { archive: 'chara/mt_eyebrow_00.unity3d', name: 'Main_1' },
    nose: { archive: 'chara/mt_nose_00.unity3d', name: 'Main_2' },
    upper: { archive: 'chara/mt_eyeline_up_50.unity3d', name: 'Main_7_' + headId },
    shadow: { archive: 'chara/mt_eyeline_up_50.unity3d', name: 'Shade_7_' + headId },
    lower: { archive: 'chara/mt_eyeline_down_50.unity3d', name: 'Main_21_' + headId },
  })
  expect(selectFaceLines(lists, selected).upper.name).toBe('Main_7')
})

it('rejects missing pairs, invalid empty slots, wrong sources and unsupported IDs', () => {
  for (const fault of ['nose', 'eye', 'shadow', 'icon', 'source', 'id'] as const)
    expect(
      () => readFaceLineLists(faceLineLists(false, fault), faceLineLists(true)),
      fault,
    ).toThrow()
  const records = faceLineLists()
  const lists = readFaceLineLists(records, faceLineLists(true))
  records.delete('mt_eyebrow_00')
  expect(() => readFaceLineLists(records, faceLineLists(true))).toThrow(
    'Missing Maker face line list',
  )
  for (const key of Object.keys(selected))
    expect(() => selectFaceLines(lists, { ...selected, [key]: 840 }), key).toThrow()
})

it('resolves additional menu rows separately from the head-specific eye variants', () => {
  const lists = readFaceLineLists(faceLineLists(), faceLineLists(true))
  expect(lists.eyebrow.get(201)?.possess).toBe(2)
  expect(lists.upper.size).toBe(62)
  expect(lists.lower.size).toBe(22)
  const extra = { ...selected, eyebrowId: 201, noseId: 200, eyelineUpId: 208 }
  const refs = selectFaceLines(lists, extra)
  expect(refs.eyebrow).toEqual({ archive: 'chara/mt_eyebrow_50.unity3d', name: 'Main_201' })
  expect(refs.nose).toEqual({ archive: 'chara/mt_nose_50.unity3d', name: 'Main_200' })
  expect(refs.upper).toEqual({ archive: 'chara/mt_eyeline_up_50.unity3d', name: 'Main_208' })
  expect(selectFaceLines(lists, { ...extra, headId: 201 })).toMatchObject({
    upper: { name: 'Main_208_201' },
    shadow: { name: 'Shade_208_201' },
    eyebrow: refs.eyebrow,
    nose: refs.nose,
  })
  expect(() => readFaceLineLists(faceLineLists(), faceLineLists(true, 'id'))).toThrow()
  expect(() => readFaceLineLists(faceLineLists(), faceLineLists())).toThrow(
    'Missing Maker face line list',
  )
})
