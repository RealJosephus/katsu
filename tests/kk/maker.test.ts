import { expect, it } from 'vitest'
import { inspectMember, prepareCopy } from '../../src/document/files'
import {
  makerDefaults,
  makerFields,
  makerGesture,
  makerInput,
  makerPercent,
  makerRange,
  makerFieldRange,
  makerSliderState,
  makerShapeState,
  makerSubmission,
  makerValue,
} from '../../src/document/maker'
import { Workspace } from '../../src/document/workspace'
import { readSliderLimits } from '../../src/formats/kk/sliderUnlocker'
import { sampleCard } from '../fixtures/kk'

const unlocked = readSliderLimits('')

it('selects a matching profile from the Parameter block and reads a separate initial card', async () => {
  const card = await inspectMember(sampleCard(), 'New.png')
  expect(card.makerSex).toBe(1)
  const defaults = makerDefaults(card)
  const bytes = sampleCard()
  const field = makerFields(card).get('f6')!
  new DataView(bytes.buffer).setFloat32(field.offset, 0.875)
  const index = new TextDecoder('latin1').decode(bytes).lastIndexOf('sex')
  expect(index).toBeGreaterThan(0)
  bytes[index + 3] = 0
  const other = await inspectMember(bytes, 'Other.png')
  expect(other.makerSex).toBe(0)
  expect(makerFields(other).get('f6')!.value).toBe(0.875)
  expect(defaults.reset('f6')).toBe(0.5)
  bytes[index + 3] = 2
  const unknown = await inspectMember(bytes, 'Other.png')
  expect(unknown.makerSex).toBeUndefined()
  expect(() => makerFields(unknown)).toThrow('profile')
  const sun = await inspectMember(sampleCard('KKS'), 'Sun.png')
  expect(() => makerFields(sun)).toThrow('profile')
})

it('reads only the enabled slider settings and keeps numeric entry separate from drag limits', () => {
  const custom = readSliderLimits(
    '[Other]\nMinimum slider value = 5\n[Slider Limits]\n# slider\nMinimum slider value = -50\nMaximum slider value = 175',
  )
  expect(custom).toEqual({ minimum: -0.5, maximum: 1.75 })
  expect(makerRange(0.3, custom)).toEqual(custom)
  expect(makerRange(2.01, unlocked)).toEqual({ minimum: -1, maximum: 3 })
  expect(makerRange(-1.24, unlocked)).toEqual({ minimum: -2, maximum: 2 })
  expect(makerRange(8, unlocked)).toEqual({ minimum: -1, maximum: 5 })
  expect(makerRange(8)).toEqual({ minimum: 0, maximum: 1 })
  for (const bad of ['42', '-501', '-45.1', '-1\nMinimum slider value = 0']) {
    expect(() => readSliderLimits('[Slider Limits]\nMinimum slider value = ' + bad)).toThrow()
  }
  expect(makerInput('47.5')).toBe('475')
  expect(makerSubmission(makerInput('47.5'))).toBe(1)
  expect(makerSubmission(makerInput('47.5', unlocked), unlocked)).toBe(4.75)
  expect(makerSubmission('47.5', unlocked)).toBe(Math.fround(0.475))
  expect(makerInput('-2-0.1', unlocked)).toBe('-201')
  expect(makerInput('5a6')).toBe('56')
  expect(makerInput('1996')).toBe('199')
  expect(makerSubmission('-999', unlocked)).toBe(-5)
  expect(makerSubmission('1996', unlocked)).toBe(5)
  expect(makerSubmission('-')).toBe(0)
})

it('matches stock truncation and the extended nearest-even display including float32 ties', () => {
  const samples = [0.125, 0.375, 0.625, 0.875, -0.125, -0.375, 0.475, 0.465, 0.637, 0.58]
  expect(samples.map((v) => makerPercent(v, unlocked))).toEqual([
    12, 38, 62, 88, -12, -38, 47, 47, 64, 58,
  ])
  expect(samples.slice(6).map((v) => makerPercent(v))).toEqual([47, 46, 63, 58])
})

it('keeps an outlier at a stationary endpoint and never releases a superseding edit', async () => {
  const bytes = sampleCard()
  const original = await inspectMember(bytes, 'Original.png')
  new DataView(bytes.buffer).setFloat32(makerFields(original).get('b24')!.offset, -0.125)
  const asset = await inspectMember(bytes, 'Extended.png')
  const workspace = new Workspace()
  workspace.add([asset])
  const field = makerFields(asset).get('b24')!
  const range = makerRange(-0.125)
  const drag = () => makerGesture(workspace, field, range)!
  const first = drag()
  first.move(0)
  first.finish()
  expect(makerValue(workspace, field)).toBe(-0.125)
  expect(workspace.revision).toBe(1)
  const second = drag()
  second.move(0.25)
  second.move(0)
  second.finish()
  expect(makerValue(workspace, field)).toBe(0)
  workspace.undo()
  const stale = drag()
  workspace.cancel()
  const final = drag()
  final.move(0.5)
  stale.move(1)
  stale.finish()
  stale.cancel()
  expect(workspace.preview?.value).toBe(0.5)
  final.cancel()
  expect(makerValue(workspace, field)).toBe(-0.125)
})

it('commits ordered changes once and preserves every other byte of the character', async () => {
  const data = sampleCard('KK', true)
  const asset = await inspectMember(data, 'Original.png')
  const workspace = new Workspace()
  workspace.add([asset])
  const fields = makerFields(asset)
  expect(fields.size).toBe(103)
  expect(fields.get('face.cheekGlossPower')?.value).toBe(Math.fround(0.31))
  const ids = [
    'body.bustWeight',
    'face.detailPower',
    'body.detailPower',
    'body.areolaSize',
    'body.skinGlossPower',
    'body.bustSoftness',
  ]
  expect(ids.map((id) => fields.get(id)?.value)).toEqual([0.625, 0.25, 0.875, 0.75, 0.125, 0.375])
  const edits = ids.map((field, i) => ({ field, value: (i - 2) / 4 }))
  const seen: number[] = []
  workspace.subscribe(() => seen.push(workspace.revision))
  const intent = workspace.capture()
  for (const invalid of [
    { field: 'f1', value: NaN },
    edits[0]!,
    { field: 'detailPower', value: 0 },
  ]) {
    expect(() => workspace.commitFields([...edits, invalid], intent)).toThrow()
  }
  expect(seen).toEqual([])
  workspace.commitFields(edits, intent)
  expect(workspace.selected!.writes).toEqual(edits)
  expect(() => workspace.commitFields(edits, intent)).toThrow('changed')
  workspace.commitFields(edits)
  expect(seen).toEqual([2])
  const expected = data.slice()
  const view = new DataView(expected.buffer)
  for (const { field, value } of edits) view.setFloat32(fields.get(field)!.offset, value)
  const { copy } = await prepareCopy(asset.source, workspace.selected!.writes)
  expect(new Uint8Array(await copy.arrayBuffer())).toEqual(expected)
  workspace.undo()
  expect(workspace.selected!.writes).toEqual([])
  workspace.redo()
  expect(workspace.selected!.writes).toEqual(edits)
  workspace.begin('b0')
  expect(() => workspace.commitFields(edits)).toThrow('idle')
  workspace.cancel()
  workspace.commitFields([
    { field: 'b1', value: 0.1 },
    { ...edits[0]!, value: 0.625 },
  ])
  expect(workspace.selected!.writes.map((w) => w.field)).toEqual([...ids.slice(1), 'b1', ids[0]])
})

it('retains the live shared axis across release, cancellation, undo and an explicit write back', async () => {
  const w = new Workspace()
  w.add([await inspectMember(sampleCard(), 'A.png')])
  w.commitFields([
    { field: 'b23', value: 0.75 },
    { field: 'b22', value: 0.125 },
  ])
  const read = () => makerShapeState(w)
  expect(read().widthLast).toBe(true)
  expect(read().values.slice(22, 24)).toEqual(Float32Array.of(0.125, 0.75))
  w.begin('b23')
  expect(read().widthLast).toBe(true)
  w.move(0.5)
  expect(read().widthLast).toBe(false)
  w.cancel()
  expect(read().widthLast).toBe(true)
  w.commitFields([{ field: 'b23', value: 0.5 }])
  expect(read().widthLast).toBe(false)
  w.undo()
  expect(read().widthLast).toBe(true)
  w.redo()
  expect(read().widthLast).toBe(false)
})

it('separates lower waist card values, display limits and live pose input without dirtying the source', async () => {
  for (const value of [-0.08, 1.13]) {
    const bytes = sampleCard()
    const fields = makerFields(await inspectMember(bytes, 'Source.png'))
    for (const id of ['b24', 'b27'])
      new DataView(bytes.buffer).setFloat32(fields.get(id)!.offset, value)
    const card = await inspectMember(bytes, 'Loaded.png')
    const w = new Workspace()
    w.add([card])
    const width = makerFields(card).get('b24')!,
      hip = makerFields(card).get('b27')!
    const stored = Math.fround(value)
    const endpoint = value < 0 ? 0 : 1
    const state = () => makerSliderState(w, width)
    expect(state()).toEqual({
      stored,
      displayed: endpoint,
      effective: stored,
      range: { minimum: 0, maximum: 1 },
    })
    expect(makerSliderState(w, width, unlocked)).toEqual({
      stored,
      displayed: stored,
      effective: stored,
      range: value < 0 ? { minimum: -1, maximum: 1 } : { minimum: 0, maximum: 2 },
    })
    expect(makerSliderState(w, hip, unlocked)).toEqual({
      stored,
      displayed: stored,
      effective: stored,
      range: unlocked,
    })
    expect(makerSliderState(w, hip).displayed).toBe(endpoint)
    expect(makerShapeState(w).values[24]).toBe(stored)
    const touch = makerGesture(w, width, state().range)!
    touch.move(endpoint)
    touch.finish()
    expect(w.revision).toBe(1)
    const drag = makerGesture(w, width, state().range)!
    drag.move(0.5)
    expect(state()).toMatchObject({ stored, displayed: 0.5, effective: 0.5 })
    drag.finish()
    expect(makerShapeState(w).values[24]).toBe(0.5)
    w.undo()
    expect(state().effective).toBe(stored)
    expect(w.selected!.writes).toEqual([])
    expect(makerFieldRange(width, stored, unlocked)).toEqual(
      value < 0 ? { minimum: -1, maximum: 1 } : { minimum: 0, maximum: 2 },
    )
  }
})
