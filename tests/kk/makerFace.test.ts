import { bindMakerEyes } from '../../src/scene/makerEyes'
import { readFile } from 'node:fs/promises'
import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { readMakerFace } from '../../src/assets/makerFace'
import { inspectMember } from '../../src/document/files'
import { makerExpressionState, replaceMakerCard } from '../../src/document/maker'
import { Workspace, changes } from '../../src/document/workspace'
import { memorySource } from '../../src/io/source'
import {
  bindMakerFace,
  bindMakerPatterns,
  createMakerBlink,
  createPatternBlend,
  faceAmounts,
  faceWeights,
} from '../../src/scene/makerFace'
import { faceFixture } from '../assets/faceFixture'
import { sampleCard } from '../fixtures/kk'

const correction = { up: 0, down: 0.25, side: 0.125 }
const gaze = { horizontal: 0.25, vertical: -0.25 }
const controls = { eyes: 0.8, mouth: 0.247, blink: false, eyesLast: false }

it('limits openness, corrects for gaze, and truncates in single precision after applying the forced rate', () => {
  expect(faceAmounts(correction, gaze, controls, 0.5)).toEqual({ eyes: 65, brows: 100, mouth: 24 })
  expect(faceAmounts(correction, gaze, { ...controls, blink: true }, 0.5)).toEqual({
    eyes: 32,
    brows: 50,
    mouth: 24,
  })
  expect(faceAmounts(correction, gaze, { ...controls, eyesLast: true }, 0.5).eyes).toBe(52)
  expect(
    faceAmounts(correction, { horizontal: -1, vertical: -1 }, { ...controls, eyes: 1 }, 0).eyes,
  ).toBe(69)
  expect(
    faceAmounts(
      correction,
      { horizontal: 0, vertical: 1 },
      { ...controls, eyes: 1, mouth: 0.57 },
      0,
    ),
  ).toEqual({ eyes: 92, brows: 100, mouth: 57 })
  expect(() => faceAmounts(correction, { ...gaze, vertical: NaN }, controls, 1)).toThrow()
})

it('counts closed frames independently of elapsed time and samples before switching phases', () => {
  const values = [0.25, 0, 0.5, 0, 0.75]
  const blink = createMakerBlink({ frequency: 10, speed: 0.25 }, () => values.shift()!)
  expect(blink(0)).toBe(1)
  expect(blink(0.4)).toBe(1)
  expect(values).toHaveLength(4)
  expect(blink(0.5)).toBe(1)
  expect(blink(0.625)).toBe(0.5)
  expect(blink(0.75)).toBe(0)
  expect(blink(1)).toBe(0)
  expect(blink(1.25)).toBe(0)
  expect(blink(1.375)).toBe(0.5)
  expect(blink(1.625)).toBe(1)
  expect(blink(2.9)).toBe(1)
  expect(values).toEqual([])
})

it('evaluates the selected channels on matched meshes and preserves unaffected deltas', async () => {
  const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
  const data = await readMakerFace(memorySource(faceFixture()), decode)
  const renderers = new Map(data.targets.map((t, i) => [i, t.rendererId]))
  const patterns = { eyes: 0, brows: 0, mouth: 1 }
  const rig = { data, renderers, gaze, patterns }
  const amounts = { eyes: 75, brows: 100, mouth: 60 }
  const evalFace = bindMakerFace(rig, data.targets)
  const a = evalFace(amounts)
  expect(evalFace({ ...amounts })).toBe(a)
  expect([...faceWeights(data.targets[2]!, amounts, patterns)]).toEqual([0, 100])
  expect(a.get(1)!.delta![0]).toBe(0.125)
  expect(a.get(1)!.delta![12]).toBeCloseTo(0.3)
  const b = evalFace({ ...amounts, eyes: 0 })
  expect(b.get(1)!.delta![0]).toBe(0.5)
  expect(b.get(0)).toBe(a.get(0))
  expect(b.get(2)).toBe(a.get(2))
  expect(() => faceWeights(data.targets[1]!, amounts, { ...patterns, eyes: 2 })).toThrow()
  expect(() =>
    bindMakerFace(
      rig,
      data.targets
        .slice()
        .reverse()
        .map((t) => ({ ...t, positions: new Float32Array(t.positions.length) })),
    ),
  ).toThrow(/Unmatched/)
  expect(() => bindMakerFace({ ...rig, renderers: new Map() }, data.targets)).toThrow(/Incomplete/)
  expect(() =>
    bindMakerFace(
      { ...rig, renderers: new Map(renderers).set(2, data.targets[0]!.rendererId) },
      data.targets,
    ),
  ).toThrow(/Unmatched/)
})

it('retains the active expression and last writer across a native card load and undo', async () => {
  const card = (eyesOpenMax: number, eyesBlink: boolean, mouthOpenMax: number) =>
    inspectMember(
      sampleCard(
        'KK',
        false,
        encode({ version: '0.0.0', eyesOpenMax, eyesBlink, mouthOpenMax }, { forceFloat32: true }),
      ),
      'Model.png',
    )
  const source = await card(0.5, true, 0.25),
    next = await card(0.75, true, 0.125)
  const w = new Workspace()
  w.add([source])
  const read = () => makerExpressionState(w)
  const stale = w.capture()
  w.commitFields([{ field: 'status.eyesBlink', value: 0 }])
  expect(read()).toEqual({ eyes: 0.5, mouth: 0.25, blink: false, eyesLast: false })
  w.begin('status.eyesOpenMax')
  w.move(0.75)
  expect(read().eyesLast).toBe(true)
  expect(() => replaceMakerCard(w, next, w.capture())).toThrow()
  w.cancel()
  expect(read().eyesLast).toBe(false)
  w.commitFields([{ field: 'status.eyesOpenMax', value: 0.75 }])
  expect(() => replaceMakerCard(w, next, stale)).toThrow()
  const active = read()
  replaceMakerCard(w, next, w.capture())
  expect(w.selected!.asset).toBe(next)
  expect(read()).toEqual(active)
  expect(changes(w.selected!)).toEqual([
    { field: 'status.eyesBlink', value: 0 },
    { field: 'status.mouthOpenMax', value: 0.25 },
  ])
  w.undo()
  expect(w.selected!.asset).toBe(source)
  expect(read()).toEqual(active)
  w.undo()
  expect(read().eyesLast).toBe(false)
  w.redo()
  w.redo()
  expect(read().eyesLast).toBe(true)
  expect(() => w.replace(source, w.capture(), [{ field: 'status.eyesBlink', value: 2 }])).toThrow()
  expect(w.selected!.asset).toBe(next)
})

it('advances pattern clocks independently and interrupts from the previous target', () => {
  const base = { brows: 0, eyes: 0, mouth: 0 }
  const blend = createPatternBlend(base)
  expect(blend.active).toBe(false)
  expect(blend.advance(10)).toEqual(base)
  blend.select({ ...base, brows: 1 })
  expect(blend.advance(0.075)).toEqual({ ...base, brows: { from: 0, to: 1, rate: 0.5 } })
  blend.select({ ...base, brows: 1, mouth: 3 })
  expect(blend.advance(0.075)).toEqual({ ...base, brows: 1, mouth: { from: 0, to: 3, rate: 0.5 } })
  blend.select({ ...base, brows: 2, mouth: 4 })
  blend.select({ ...base, brows: 1, mouth: 4 })
  expect(blend.active).toBe(true)
  expect(blend.advance(0.075)).toEqual({
    eyes: 0,
    brows: { from: 2, to: 1, rate: 0.5 },
    mouth: { from: 3, to: 4, rate: 0.5 },
  })
  expect(blend.advance(0.2)).toEqual({ ...base, brows: 1, mouth: 4 })
  expect(blend.active).toBe(false)
  expect(() => blend.advance(-1)).toThrow()
  expect(() => blend.advance(NaN)).toThrow()
})

it('accumulates shared channels in source order without rounding the complement early', async () => {
  const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
  const data = await readMakerFace(memorySource(faceFixture()), decode)
  const renderers = new Map(data.targets.map((t, i) => [i, t.rendererId]))
  const patterns = { brows: 0, eyes: 0, mouth: 0 }
  const rig = { data, renderers, gaze, patterns }
  const amounts = { brows: 0, eyes: 30, mouth: 60 }
  const evaluate = bindMakerFace(rig, data.targets)
  const a = evaluate(amounts)
  const blend = createPatternBlend(patterns)
  blend.select({ ...patterns, brows: 1 })
  const b = evaluate(amounts, blend.advance(1 / 30))
  const mid = blend.advance(1 / 30)
  expect([...faceWeights(data.targets[0]!, amounts, mid)]).toEqual([
    Math.fround(100 * (1 - Math.fround(4 / 9))),
    Math.fround(100 * Math.fround(4 / 9)),
  ])
  expect([
    ...faceWeights(data.targets[0]!, amounts, {
      ...patterns,
      brows: { from: 0, to: 1, rate: 0.5 },
    }),
  ]).toEqual([50, 50])
  const c = evaluate(amounts, mid)
  expect(b.get(0)).not.toBe(a.get(0))
  expect(c.get(0)).not.toBe(b.get(0))
  expect(c.get(1)).toBe(a.get(1))
  expect(c.get(2)).toBe(a.get(2))
  const d = evaluate(amounts, blend.advance(1))
  expect(evaluate({ ...amounts }, blend.advance(1))).toBe(d)
})

it('switches the two bound tongue renderers immediately and rejects mismatched slots', async () => {
  const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
  const data = await readMakerFace(memorySource(faceFixture()), decode)
  const renderers = new Map(data.targets.map((t, i) => [i, t.rendererId]))
  const base = { data, renderers, gaze, patterns: { brows: 0, eyes: 1, mouth: 0 } }
  const initial = { ...controls, browPattern: 5, mouthPattern: 21 }
  const choice = bindMakerPatterns({ ...base, tongue: { head: 2, body: 3 } }, 4, initial)
  expect(choice.hidden).toEqual(new Set([2]))
  expect(choice.advance(0)).toEqual({ eyes: 1, brows: 5, mouth: 21 })
  choice.select({ ...initial, mouthPattern: 22 })
  expect(choice.hidden).toEqual(new Set([3]))
  expect(choice.advance(0).mouth).toEqual({ from: 21, to: 22, rate: 0 })
  choice.select(initial)
  expect(choice.hidden).toEqual(new Set([2]))
  expect(choice.advance(1).mouth).toBe(21)
  expect(() => bindMakerPatterns(base, 4, initial)).toThrow(/tongue/)
  for (const [head, body] of [
    [2, 2],
    [2, 1],
    [1, 3],
    [2, 4],
    [-1, 3],
  ] as const)
    expect(() => bindMakerPatterns({ ...base, tongue: { head, body } }, 4, initial)).toThrow(
      /tongue/,
    )
})

it('changes eye materials immediately even when the new ID has the same morph pair', async () => {
  const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
  const data = await readMakerFace(memorySource(faceFixture()), decode)
  const renderers = new Map(data.targets.map((t, i) => [i, t.rendererId]))
  const base = { data, renderers, gaze, patterns: { brows: 0, eyes: 0, mouth: 0 } }
  const normal = { id: 0, morph: 0, showBase: true, showIris: true }
  const mark = {
    ...normal,
    id: 24,
    morph: 2,
    overlay: { archive: 'chara/mt_eye_00.unity3d', name: 'Star' },
  }
  const heart = { ...mark, id: 25, overlay: { ...mark.overlay, name: 'Heart' } }
  const meshes = [
    'cf_O_eyeline',
    'cf_O_eyeline_low',
    'cf_Ohitomi_L',
    'cf_Ohitomi_R',
    'cf_Ohitomi_L02',
    'cf_Ohitomi_R02',
    'cf_O_gag_eye_00',
    'cf_O_gag_eye_01',
    'cf_O_gag_eye_02',
  ].map((name) => ({ name }))
  const eyes = bindMakerEyes(meshes, [heart, normal, mark])
  const choice = bindMakerPatterns(base, meshes.length, { ...controls, eyePattern: 0 }, eyes)
  choice.select({ ...controls, eyePattern: 24 })
  const mid = choice.advance(0.05).eyes
  expect(mid).toMatchObject({ from: 0, to: 2 })
  expect(choice.eye?.pattern).toBe(mark)
  choice.select({ ...controls, eyePattern: 25 })
  expect(choice.advance(0).eyes).toEqual(mid)
  expect(choice.eye?.pattern).toBe(heart)
  expect(choice.advance(1).eyes).toBe(2)
  expect(choice.active).toBe(false)
  expect(() => bindMakerPatterns(base, meshes.length, controls, eyes)).toThrow(/selection/)
  expect(() => bindMakerPatterns(base, meshes.length, { ...controls, eyePattern: 24 })).toThrow(
    /assembly/,
  )
})
