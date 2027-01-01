import { it, expect } from 'vitest'
import type { MakerCurves, ShapeTable } from '../../src/assets/makerCurves'
import { createMakerPose } from '../../src/scene/makerPose'

const local = Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1)
const nodes = [
  { name: 'root', parent: -1, local },
  { name: 'head', parent: 0, local },
]
function drive(name: string, control: number) {
  const samples = new Float32Array(270)
  for (let i = 0; i < 27; i++) {
    samples.set(local, i * 10)
    const x = i === 0 ? -0.25 : i === 26 ? 1.25 : (i - 1) / 24
    samples[i * 10] = x - 0.5
    samples[i * 10 + 7] = x + 0.5
  }
  return { name, control, neutral: local, samples }
}
const keys = Float32Array.from({ length: 225 }, (_, i) =>
  i % 9 === 1 ? Math.floor(i / 9) : i % 9 === 5 ? 90 : 0,
)
const table: ShapeTable = { tracks: new Map(), bindings: [] }
const curves: MakerCurves = {
  body: table,
  head: {
    tracks: new Map([['head', keys]]),
    bindings: [{ name: 'head', control: 44, axes: [1, 5], keys }],
  },
}
const vector = () => new Float32Array(96).fill(0.5)

it('rejects an animation clock on a rest pose', () => {
  const pose = createMakerPose(nodes, curves, [])
  expect(() => pose(vector(), false, { normalized: 0 })).toThrow('animation time')
})

it('reconstructs from neutral with additive translations, multiplicative scales and face rotation', () => {
  const pose = createMakerPose(nodes, curves, [drive('root', 0), drive('root', 2)])
  const v = vector()
  const first = pose(v)
  v[0] = 1.25
  v[2] = 0.75
  v[44] = 0.25
  const result = pose(v)
  expect(result.local[0]).toBe(1)
  expect(result.local[7]).toBe(1.75 * 1.25)
  expect(result.world[1]![12]).toBe(1)
  expect(result.world[1]![13]).toBe(6)
  expect(result.world[1]![1]).toBeCloseTo(1)
  expect(result.world[1]![4]).toBeCloseTo(-1.75 * 1.25)
  expect(pose(vector())).toEqual(first)
})

it('resolves shared skirt channels even when the last write restored neutral', () => {
  const name = 'cf_d_sk_01_00'
  const pose = createMakerPose([{ name, parent: -1, local }], { body: table, head: table }, [
    drive(name, 23),
  ])
  const v = vector()
  v[22] = 0.25
  expect(pose(v, true).local[0]).toBe(-0.25)
  expect(pose(v, false).local[0]).toBe(0)
  v[23] = 0.75
  expect(pose(v, false).local[0]).toBe(0.25)
  expect(pose(v, true).local[0]).toBe(-0.25)
})

it('rejects unordered parents, ambiguous targets and invalid response data before posing', () => {
  expect(() => createMakerPose([{ name: 'x', parent: 0, local }], curves, [])).toThrow('hierarchy')
  expect(() => createMakerPose([...nodes, nodes[1]!], curves, [])).toThrow('Ambiguous')
  const d = drive('root', 0)
  expect(() => createMakerPose(nodes, curves, [d, d])).toThrow('response')
  d.samples[6] = 0
  expect(() => createMakerPose(nodes, curves, [d])).toThrow('rotation')
})
