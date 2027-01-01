import { expect, it } from 'vitest'
import {
  readFaceLayerLists,
  selectFaceLayers,
  selectIrisLayers,
  selectMakeupLayers,
} from '../../src/formats/kk/faceLayers'
import { faceLayerLists } from '../fixtures/appearance'

const selected = {
  headId: 0,
  eyebrowId: 1,
  noseId: 4,
  eyelineUpId: 7,
  eyelineDownId: 21,
  whiteId: 3,
}

it('resolves both face paints and keeps the lip line separate from the lipstick', () => {
  const lists = readFaceLayerLists(faceLayerLists(), faceLayerLists(true))
  const ids = {
    eyeshadowId: 7,
    cheekId: 6,
    lipId: 5,
    lipLineId: 4,
    moleId: 3,
    paintId: [23, 202],
  } as const
  expect([...lists.paint.keys()].slice(-4)).toEqual([0, 202, 201, 200])
  expect(selectMakeupLayers(lists, ids)).toEqual({
    eyeshadow: { archive: 'chara/mt_eyeshadow_00.unity3d', name: 'Main_7' },
    cheek: { archive: 'chara/mt_cheek_00.unity3d', name: 'Main_6' },
    lip: { archive: 'chara/mt_lip_00.unity3d', name: 'Main_5' },
    lipLine: { archive: 'chara/mt_lipline_00.unity3d', name: 'Main_4' },
    mole: { archive: 'chara/mt_mole_00.unity3d', name: 'Main_3' },
    first: { archive: 'chara/mt_face_paint_00.unity3d', name: 'Main_23' },
    second: { archive: 'chara/mt_face_paint_50.unity3d', name: 'Main_202' },
  })
  expect(
    selectMakeupLayers(lists, {
      eyeshadowId: 0,
      cheekId: 0,
      lipId: 0,
      lipLineId: 0,
      moleId: 0,
      paintId: [0, 0],
    }),
  ).toEqual({
    eyeshadow: null,
    cheek: null,
    lip: null,
    lipLine: null,
    mole: null,
    first: null,
    second: null,
  })
  const repeated = selectMakeupLayers(lists, { ...ids, paintId: [200, 200] })
  expect(repeated.first).toBe(repeated.second)
  expect(() => selectMakeupLayers(lists, { ...ids, paintId: [1, 24] })).toThrow('paint')
  expect(() => selectMakeupLayers(lists, { ...ids, moleId: 4 })).toThrow('mole')
  lists.lip.set(5, { ...lists.lip.get(5)!, main: null })
  expect(() => selectMakeupLayers(lists, ids)).toThrow('lip')
})

it('selects separate irises and gradients and shared highlights without head suffixes', () => {
  const lists = readFaceLayerLists(faceLayerLists(), faceLayerLists(true))
  const colors = [0, 0, 0, 1] as const
  const left = {
    id: 76,
    gradMaskId: 0,
    baseColor: colors,
    subColor: colors,
    gradOffsetY: 0,
    gradBlend: 0,
    gradScale: 1,
  }
  const right = { ...left, id: 217, gradMaskId: 3 }
  const pair = { pupil: [left, right], hlUpId: 211, hlDownId: 208 } as const
  expect([
    lists.iris.size,
    lists.gradient.size,
    lists.highlightUp.size,
    lists.highlightDown.size,
  ]).toEqual([95, 4, 53, 35])
  expect(selectIrisLayers(lists, pair)).toEqual({
    left: {
      main: { archive: 'chara/mt_eye_00.unity3d', name: 'Main_76' },
      gradient: { archive: 'chara/mt_eye_gradation_00.unity3d', name: 'Main_0' },
    },
    right: {
      main: { archive: 'chara/mt_eye_50.unity3d', name: 'Main_217' },
      gradient: { archive: 'chara/mt_eye_gradation_00.unity3d', name: 'Main_3' },
    },
    upper: { archive: 'chara/mt_eye_hi_up_50.unity3d', name: 'Main_211' },
    lower: { archive: 'chara/mt_eye_hi_down_50.unity3d', name: 'Main_208' },
  })
  expect(() => selectIrisLayers(lists, { ...pair, hlUpId: 212 })).toThrow('highlightUp')
  expect(() => selectIrisLayers(lists, { ...pair, hlDownId: 26 })).toThrow('highlightDown')
  expect(() => selectIrisLayers(lists, { ...pair, pupil: [left, { ...right, id: 77 }] })).toThrow(
    'iris',
  )
  expect(() =>
    selectIrisLayers(lists, { ...pair, pupil: [{ ...left, gradMaskId: 4 }, right] }),
  ).toThrow('gradient')
})

it('retains the source order and distinguishes the two empty face line choices', () => {
  const lists = readFaceLayerLists(faceLayerLists(), faceLayerLists(true))
  expect([...lists.nose.keys()]).toEqual([4, 3, 2, 1, 0, 201, 200])
  expect([...lists.upper.keys()][0]).toBe(52)
  expect(lists.lower.get(21)?.thumbnail).toEqual(lists.nose.get(4)?.thumbnail)
  expect(selectFaceLayers(lists, selected)).toEqual({
    eyebrow: { archive: 'chara/mt_eyebrow_00.unity3d', name: 'Main_1' },
    nose: null,
    sclera: { archive: 'chara/mt_eye_white_00.unity3d', name: 'Main_3' },
    upper: { archive: 'chara/mt_eyeline_up_00.unity3d', name: 'Main_7' },
    shadow: { archive: 'chara/mt_eyeline_up_00.unity3d', name: 'Shade_7' },
    lower: { archive: 'chara/mt_eyeline_down_00.unity3d', name: 'Main_21' },
  })
})

it.each([200, 201])('uses the additional maps only for eye lines on head %i', (headId) => {
  const lists = readFaceLayerLists(faceLayerLists(), faceLayerLists(true))
  const refs = selectFaceLayers(lists, { ...selected, headId, noseId: 2 })
  expect(refs).toEqual({
    eyebrow: { archive: 'chara/mt_eyebrow_00.unity3d', name: 'Main_1' },
    nose: { archive: 'chara/mt_nose_00.unity3d', name: 'Main_2' },
    sclera: { archive: 'chara/mt_eye_white_00.unity3d', name: 'Main_3' },
    upper: { archive: 'chara/mt_eyeline_up_50.unity3d', name: 'Main_7_' + headId },
    shadow: { archive: 'chara/mt_eyeline_up_50.unity3d', name: 'Shade_7_' + headId },
    lower: { archive: 'chara/mt_eyeline_down_50.unity3d', name: 'Main_21_' + headId },
  })
  expect(selectFaceLayers(lists, selected).upper.name).toBe('Main_7')
})

it('rejects missing pairs, invalid empty slots, wrong sources and unsupported IDs', () => {
  for (const fault of ['nose', 'eye', 'shadow', 'icon', 'source', 'id'] as const)
    expect(
      () => readFaceLayerLists(faceLayerLists(false, fault), faceLayerLists(true)),
      fault,
    ).toThrow()
  const records = faceLayerLists()
  const lists = readFaceLayerLists(records, faceLayerLists(true))
  records.delete('mt_eyebrow_00')
  expect(() => readFaceLayerLists(records, faceLayerLists(true))).toThrow(
    'Missing Maker face layer list',
  )
  for (const key of Object.keys(selected))
    expect(() => selectFaceLayers(lists, { ...selected, [key]: 840 }), key).toThrow()
})

it('resolves additional menu rows separately from the head-specific eye variants', () => {
  const lists = readFaceLayerLists(faceLayerLists(), faceLayerLists(true))
  expect(lists.eyebrow.get(201)?.possess).toBe(2)
  expect(lists.upper.size).toBe(62)
  expect(lists.lower.size).toBe(22)
  const extra = { ...selected, eyebrowId: 201, noseId: 200, eyelineUpId: 208 }
  const refs = selectFaceLayers(lists, extra)
  expect(refs.eyebrow).toEqual({ archive: 'chara/mt_eyebrow_50.unity3d', name: 'Main_201' })
  expect(refs.nose).toEqual({ archive: 'chara/mt_nose_50.unity3d', name: 'Main_200' })
  expect(refs.upper).toEqual({ archive: 'chara/mt_eyeline_up_50.unity3d', name: 'Main_208' })
  expect(selectFaceLayers(lists, { ...extra, headId: 201 })).toMatchObject({
    upper: { name: 'Main_208_201' },
    shadow: { name: 'Shade_208_201' },
    eyebrow: refs.eyebrow,
    nose: refs.nose,
  })
  expect(() => readFaceLayerLists(faceLayerLists(), faceLayerLists(true, 'id'))).toThrow()
  expect(() => readFaceLayerLists(faceLayerLists(), faceLayerLists())).toThrow(
    'Missing Maker face layer list',
  )
})
