import { expect, it } from 'vitest'
import type { MakerCurves, ShapeBinding } from '../../src/assets/makerCurves'
import { createMakerPose } from '../../src/scene/makerPose'
import { createMakerBoneList } from '../../src/scene/wardrobeBones'

const f = Math.fround
const identity = Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1)
function fixture() {
  const names = ['cf_n_height', 'cf_s_hand_R', 'cf_s_head', 'cf_s_neck', 'cf_s_hand_L']
  const nodes = names.map((name, i) => ({
    name,
    parent: i === 0 ? -1 : 0,
    local: identity.slice(),
  }))
  nodes[3]!.local.set([1, 2, 3, 0, 0, 1, 0, 4, 5, 6])
  const body = createMakerBoneList(nodes, 'body', 0, 0)
  // A later attachment duplicates the hand name, outside the body table.
  nodes.push({ name: 'cf_s_hand_R', parent: 1, local: identity.slice() })
  const tracks = new Map<string, Float32Array>()
  const bindings: ShapeBinding[] = []
  function track(name: string, control: number, axes: number[], key: (frame: number) => number[]) {
    const keys = tracks.get(name) ?? new Float32Array(225)
    tracks.set(name, keys)
    for (let i = 0; i < 25; i++) {
      const values = key(i)
      for (const [j, axis] of axes.entries()) keys[9 * i + axis] = values[j]!
    }
    bindings.push({ name, control, axes, keys })
  }
  track('cf_a_height', 0, [6, 7, 8], (i) => [1 + i / 24, 2, 3])
  track('cf_a_height_aid', 0, [6, 7, 8], (i) => [1.055, 1 + i / 24, 2])
  track('cf_a_head', 1, [6, 7, 8], (i) => [i === 1 ? 0.75 : 4, 1, 1 + i / 24])
  track('cf_a_neck', 2, [6], (i) => [1 + i / 24])
  track('cf_a_neck', 3, [2, 8], (i) => [i / 24, 1 - i / 48])
  const curves: MakerCurves = {
    body: { tracks, bindings },
    head: { tracks: new Map(), bindings: [] },
  }
  const values = new Float32Array(96)
  values.set([0.25, 1 / 24, 0.5, 0.75])
  return { nodes, body, curves, values, bindings }
}

it('samples the original height, hand, head and neck tracks before building world transforms', () => {
  const { nodes, body, curves, values } = fixture()
  for (const sex of [0, 1] as const) {
    const pose = createMakerPose(nodes, curves, [], { body, sex })
    const first = pose(values)
    const { local, world } = first
    const factor = sex === 0 ? f(0.91) : 1
    const scale = (slot: number) => Array.from(local.slice(slot * 10 + 7, slot * 10 + 10))
    expect(scale(0)).toEqual([1.25, 2, 3])
    expect(scale(1)).toEqual([f(1.055), 1.25, 2])
    expect(scale(4)).toEqual(scale(1))
    expect(scale(5)).toEqual([1, 1, 1])
    // A single-precision key cursor lands exactly on frame one.
    const head = f(0.75 * f(1.055) * factor)
    expect(scale(2)).toEqual([head, f(1.25 * factor), f(f(1 + 1 / 24) * 2 * factor)])
    expect(world[2]![0]).toBe(head * 1.25)
    expect(Array.from(local.slice(30, 37))).toEqual([1, 0, 0.75, 0, 0, 0, 1])
    expect(scale(3)).toEqual([f(1.5 * f(1.055) * factor), 1, f(0.625 * 2 * factor)])
    const extended = values.slice()
    extended.set([1.25, -0.25, -0.25, 1.25])
    const after = pose(extended)
    expect(after.local[7]).toBe(2.25)
    expect(after.local[27]).toBe(f(4 * f(1.055) * factor))
    expect(after.local[32]).toBe(1.25)
    expect(after.local[37]).toBe(f(0.75 * f(1.055) * factor))
    expect(pose(values)).toEqual(first)
  }
})

it('rejects mismatched bone lists, calibration overlaps and invalid control masks', () => {
  const { nodes, body, curves, bindings } = fixture()
  const profile = { body, sex: 1 as const }
  expect(() =>
    createMakerPose(nodes, curves, [], { ...profile, body: { ...body, kind: 'head' } }),
  ).toThrow('source')
  const short = { ...body, nodeCount: 4 }
  expect(() => createMakerPose(nodes, curves, [], { ...profile, body: short })).toThrow('joint')
  const samples = Float32Array.from({ length: 270 }, (_, i) => identity[i % 10]!)
  expect(() =>
    createMakerPose(
      nodes,
      curves,
      [{ name: 'cf_s_head', control: 1, neutral: identity, samples }],
      profile,
    ),
  ).toThrow('Duplicate Maker proportion')
  bindings.push({ ...bindings[2]!, control: 5 })
  expect(() => createMakerPose(nodes, curves, [], profile)).toThrow('track')
  bindings.pop()
  bindings[4] = { ...bindings[4]!, axes: [2, 7] }
  expect(() => createMakerPose(nodes, curves, [], profile)).toThrow('track')
})
