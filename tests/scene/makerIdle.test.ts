import { expect, it } from 'vitest'
import { readTransformClip } from '../../src/assets/animationClip'
import {
  defaultAnimatorMotion,
  readAnimatorController,
  readAnimatorRig,
  readAnimatorState,
} from '../../src/assets/animator'
import { makerAnimationPaths, makerIdleWrites } from '../../src/assets/makerIdle'
import { readSerializedFile } from '../../src/assets/serialized'
import { crc32 } from '../../src/io/crc32'
import { memorySource } from '../../src/io/source'
import { advanceMakerIdle, bindMakerEntryNeck, bindMakerIdle } from '../../src/scene/makerIdle'
import { nextMakerFrame } from '../../src/scene/makerPlayback'
import { animationId, animatorFile } from '../fixtures/animator'

const local = Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1)
const nodes = [
  { name: 'p_cf_body_bone', parent: -1, local },
  { name: 'Arm', parent: 0, local },
  { name: 'Tip', parent: 1, local },
  { name: 'Tip', parent: 0, local },
]

async function controller(selected: number, transitions = false) {
  const poses = memorySource(animatorFile({ selected, transitions }), 'poses')
  const file = await readSerializedFile(poses)
  const fields = await readAnimatorController(poses, file, 14n)
  return { poses, file, fields }
}

async function motion() {
  const base = memorySource(animatorFile({ motion: true, unassigned: true }), 'base')
  const rig = await readAnimatorRig(base, await readSerializedFile(base), 10n)
  const { poses, file, fields } = await controller(1)
  const state = {
    ...defaultAnimatorMotion(fields, 'selector'),
    controllerId: 14n,
    range: fields.links.range,
  }
  const clip = await readTransformClip(poses, file, { ...state, paths: rig.paths })
  return {
    state,
    clip,
    writes: makerIdleWrites(clip).finish(),
    body: { avatarId: rig.avatarId, range: rig.range },
  }
}

it('selects the default state independently of the clip slot and keeps single-state readers strict', async () => {
  const { fields, poses, file } = await controller(0)
  expect(defaultAnimatorMotion(fields, 'selector')).toMatchObject({
    hash: 123,
    speed: 2,
    clipId: animationId,
    index: 1,
  })
  await expect(readAnimatorState(poses, file, 10n)).rejects.toThrow('default state')
  const invalid = await controller(2)
  expect(() => defaultAnimatorMotion(invalid.fields, 'selector')).toThrow('default state')
  const transition = await controller(1, true)
  expect(() => defaultAnimatorMotion(transition.fields, 'selector')).toThrow('state graph')
})

it('fills absent Avatar entries from complete UTF-8 paths, rejecting ambiguity and broken ancestry', () => {
  const hierarchy = [
    { id: 8n, parent: null, name: 'Root' },
    { id: 5n, parent: 8n, name: 'Arm' },
    { id: 2n, parent: 5n, name: 'Tip' },
  ]
  const hash = crc32(new TextEncoder().encode('Arm/Tip'))
  const avatar = new Map([
    [0, ''],
    [17, 'Other'],
  ])
  const { paths, present } = makerAnimationPaths(hierarchy, avatar)
  expect(paths.get(hash)).toBe('Arm/Tip')
  expect(avatar.has(hash)).toBe(false)
  expect(paths.get(17)).toBe('Other')
  expect(present.has(17)).toBe(false)
  expect(present.has(hash)).toBe(true)
  expect(() => makerAnimationPaths([], avatar)).toThrow('hierarchy')
  expect(() => makerAnimationPaths(hierarchy.slice(1), avatar)).toThrow('hierarchy')
  expect(() => makerAnimationPaths(hierarchy, new Map([[hash, 'Other']]))).toThrow('Ambiguous')
  expect(() =>
    makerAnimationPaths([...hierarchy, { id: 4n, parent: 5n, name: 'Tip' }], avatar),
  ).toThrow('Ambiguous')
})

it('animates only the relative body path, preserving sibling transforms across seeks and loops', async () => {
  const idle = await motion()
  expect(idle.state).toMatchObject({ hash: 0xfcba35e7, speed: 0.5, index: 1 })
  expect(idle.body.range.token).toBe('base')
  expect(idle.clip.range.token).toBe('poses')
  const apply = bindMakerIdle(nodes, idle)
  const out = new Float64Array(40).fill(17)
  apply(out, { normalized: 0.5 })
  const middle = out.slice()
  expect([...out.slice(20, 30)]).toEqual([0.5, 3, 5.5, 0, 1, 0, 0, 1, 2, 3])
  expect(out.slice(0, 20).every((x) => x === 17)).toBe(true)
  expect(out.slice(30).every((x) => x === 17)).toBe(true)
  apply(out, { normalized: 1 })
  expect([...out.slice(20, 30)]).toEqual([0, 2, 4, 0, 0, 0, 1, 1, 2, 3])
  apply(out, { elapsed: { numerator: 1n, denominator: 1n } })
  expect(out).toEqual(middle)
  expect(() => apply(out.subarray(1), { normalized: 0 })).toThrow('buffer')
})

it('keeps the native loop count separate from the sampled pose and the particle clock', async () => {
  const idle = await motion()
  const sample = bindMakerIdle(nodes, idle)
  let phase = 0
  for (let i = 0; i < 1000; i++)
    phase = advanceMakerIdle(idle, { seconds: 1 / 30 }, phase).normalized
  expect(phase).toBe(16.666584014892578)
  const held = advanceMakerIdle(idle, { seconds: 0.1, speed: 0 }, phase)
  expect(held).toEqual({ normalized: phase, seconds: Math.fround(0.1) })
  expect(advanceMakerIdle(idle, { seconds: 0, speed: 2 }, phase)).toEqual({
    normalized: phase,
    seconds: 0,
  })
  const first = advanceMakerIdle(idle, { seconds: 0.25, speed: 2 })
  expect(first).toEqual({ normalized: 0.25, seconds: 0.25 })
  expect(advanceMakerIdle(idle, { seconds: 0.25, speed: 2, action: 'rebind' }, phase)).toEqual(
    first,
  )
  const played = advanceMakerIdle(idle, { seconds: 0.25, action: { play: 8.5 } }, phase)
  expect(played).toEqual({ normalized: 8.5, seconds: 0.25 })
  const local = new Float64Array(40)
  sample(local, played)
  expect(local[20]).toBe(0.5)
  expect(advanceMakerIdle(idle, { seconds: 0.25 }, played.normalized).normalized).toBe(8.625)
})

it('keeps entry and body updates independent of clip actions and face edits', async () => {
  const idle = await motion()
  const input = {
    values: new Float64Array(96).fill(0.5),
    controls: { sex: 1 as const, size: 0.5, softness: 0.4, weight: 0.6 },
    widthLast: false,
  }
  const step = { seconds: 0.25 }
  const first = nextMakerFrame(idle, 1, input, step)
  expect(first).toMatchObject({ normalized: 0.125, neckTime: 'initial', refreshBust: true })
  const second = nextMakerFrame(idle, 1, input, { ...step, speed: 0 }, first)
  expect(second).toMatchObject({ normalized: 0.125, neckTime: 0.25, refreshBust: true })
  input.values[44] = 0.75
  input.values[0] = 0.5 + Number.EPSILON
  const paused = nextMakerFrame(idle, 1, input, { seconds: 0 }, second)
  expect(paused).toMatchObject({ normalized: 0.125, neckTime: 0.25, refreshBust: false })
  const rebound = nextMakerFrame(idle, 1, input, { seconds: 2, action: 'rebind' }, paused)
  expect(rebound).toMatchObject({ normalized: 1, neckTime: 1, refreshBust: false })
  expect(nextMakerFrame(idle, 1, input, { ...step, bodyUpdated: true }, paused).refreshBust).toBe(
    true,
  )
  input.values[43] = 0.3
  expect(nextMakerFrame(idle, 1, input, step, paused).refreshBust).toBe(true)
  input.values[43] = 0.5
  input.widthLast = true
  expect(nextMakerFrame(idle, 1, input, step, paused).refreshBust).toBe(true)
  input.widthLast = false
  for (const key of ['softness', 'weight'] as const) {
    const controls = { ...input.controls, [key]: 0.25 }
    expect(nextMakerFrame(idle, 1, { ...input, controls }, step, paused).refreshBust).toBe(true)
  }
  expect(nextMakerFrame(idle, 1, input, step, paused).refreshBust).toBe(false)
})

it('rejects invalid deltas even when selecting a phase without advancing the clip', async () => {
  const idle = await motion()
  for (const invalid of [-1, NaN, Infinity, 1e40]) {
    expect(() => advanceMakerIdle(idle, { seconds: invalid, action: { play: 0 } })).toThrow()
    expect(() => advanceMakerIdle(idle, { seconds: 0, speed: invalid })).toThrow()
    expect(() => advanceMakerIdle(idle, { seconds: 1, action: { play: invalid } })).toThrow()
    expect(() => advanceMakerIdle(idle, { seconds: 0 }, invalid)).toThrow()
  }
})

it('blends the two post-IK joints on entry and leaves zero-time updates untouched', () => {
  const rig = {
    neck: { id: 2n, path: ['p_cf_body_bone', 'Arm'] },
    head: { id: 3n, path: ['p_cf_body_bone', 'Arm', 'Tip'] },
    duration: 2,
    curve: [
      { time: 0, value: 0.25, inTangent: 0, outTangent: 0 },
      { time: 1, value: 1, inTangent: 0, outTangent: 0 },
    ],
  }
  const apply = bindMakerEntryNeck(nodes, rig)
  const solved = Float64Array.from(nodes.flatMap((n) => [...n.local]))
  solved.set([1, 0, 0, 0], 13)
  solved.set([0, 1, 0, 0], 23)
  solved.set([0, 0, 1, 0], 33)
  const frame = solved.slice()
  apply(frame, 'initial', 0.5)
  expect([...frame.slice(13, 17)]).toEqual([0, 0, 0, 1])
  expect([...frame.slice(23, 27)]).toEqual([0, 0, 0, 1])
  expect(frame.slice(30)).toEqual(solved.slice(30))
  frame.set(solved)
  apply(frame, 1, 0)
  expect(frame).toEqual(solved)
  apply(frame, 1, 0.5)
  expect(frame[13]).toBeCloseTo(Math.sin((Math.PI / 2) * 0.625), 6)
  expect(frame[24]).toBe(frame[13])
  expect(frame[26]).toBeCloseTo(Math.cos((Math.PI / 2) * 0.625), 6)
  frame.set(solved)
  apply(frame, 2, 0.5)
  expect(frame).toEqual(solved)
  expect(() => apply(frame, NaN, 0.5)).toThrow('time')
  expect(() => bindMakerEntryNeck(nodes, { ...rig, duration: 0 })).toThrow('transition')
  expect(() => bindMakerEntryNeck(nodes, { ...rig, head: rig.neck })).toThrow('transition')
  expect(() => bindMakerEntryNeck(nodes.slice(0, 2), rig)).toThrow('joint')
})

it('rounds each cubic operation and normalizes at both animation and transform writes', async () => {
  const idle = await motion()
  idle.clip.stream[0] = [{ time: 0, a: 3, b: 5, c: -2, d: 1 }]
  const dense = idle.clip.dense.values
  for (let i = 0; i < dense.length; i += 4) dense.set([0.3, 0.4, 0.5, 0.7], i)
  const out = new Float64Array(40)
  bindMakerIdle(nodes, idle)(out, { normalized: Math.fround(0.7) })
  expect(out[20]).toBe(3.0789997577667236)
  expect([...out.slice(23, 27)]).toEqual([
    0.30151137709617615, 0.40201514959335327, 0.5025189518928528, 0.7035264372825623,
  ])
})

it('preserves constant channels only while continuing the same bound character', async () => {
  const idle = await motion()
  expect(idle.writes).toEqual([true, true, false])
  const apply = bindMakerIdle(nodes, idle)
  const previous = new Float64Array(40).fill(8)
  const local = new Float64Array(40).fill(17)
  apply(local, { normalized: 0.5, previousLocal: previous })
  expect([...local.slice(20, 30)]).toEqual([0.5, 3, 5.5, 0, 1, 0, 0, 8, 8, 8])
  expect(previous.every((x) => x === 8)).toBe(true)
  expect(local[30]).toBe(17)
  apply(local, { normalized: 0.5, previousLocal: 'prefab' })
  expect([...local.slice(20, 30)]).toEqual([0.5, 3, 5.5, 0, 1, 0, 0, 1, 1, 1])
  apply(local, { normalized: 0.5 })
  expect([...local.slice(27, 30)]).toEqual([1, 2, 3])
  expect(() => apply(local, { normalized: 0, previousLocal: previous.subarray(1) })).toThrow(
    'buffer',
  )
  previous[28] = NaN
  expect(() => apply(local, { normalized: 0, previousLocal: previous })).toThrow('buffer')
  expect(() => bindMakerIdle(nodes, { ...idle, writes: [true] })).toThrow('write mask')
})

it('tracks varying bindings across sibling clips by target and channel', async () => {
  const { clip, body } = await motion()
  const channels = makerIdleWrites(clip)
  const same = { ...clip, bindings: clip.bindings.slice().reverse() }
  channels.include(same)
  const initial = channels.finish()
  const changed = clip.constant.slice()
  changed[2] = Math.fround(3.000001)
  channels.include({ ...same, constant: changed })
  expect(initial).toEqual([true, true, false])
  expect(channels.finish()).toEqual([true, true, true])
  const variable = makerIdleWrites(clip)
  const [position, rotation, scale] = clip.bindings
  variable.include({
    ...clip,
    bindings: [{ ...scale!, offset: 0 }, rotation!, { ...position!, offset: 7 }],
  })
  expect(variable.finish()).toEqual([true, true, true])
  expect(() => channels.include({ ...clip, bindings: clip.bindings.slice(1) })).toThrow(
    'Incomplete',
  )
  expect(() => channels.include({ ...clip, bindings: [...clip.bindings, position!] })).toThrow(
    'Incompatible',
  )
  expect(() => channels.include({ ...clip, range: body.range })).toThrow('version')
})

it('rejects missing and ambiguous targets and a clip attributed to the prefab', async () => {
  const idle = await motion()
  expect(() => bindMakerIdle([nodes[0]!, nodes[3]!], idle)).toThrow('target')
  expect(() => bindMakerIdle([...nodes, nodes[2]!], idle)).toThrow('target')
  expect(() => bindMakerIdle([...nodes, nodes[0]!], idle)).toThrow('root')
  expect(() =>
    bindMakerIdle(nodes, { ...idle, clip: { ...idle.clip, range: idle.body.range } }),
  ).toThrow('version')
})
