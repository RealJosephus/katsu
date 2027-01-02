import { expect, test } from 'vitest'
import { inspectMember, prepareCopy } from '../../src/document/files'
import { makerDynamicState } from '../../src/document/maker'
import { Workspace } from '../../src/document/workspace'
import { makerBustResponse, makerDynamicProfiles } from '../../src/scene/makerDynamicProfiles'
import { dynamicsFixture } from '../assets/dynamicsFixture'
import { sampleCard } from '../fixtures/kk'

const f = Math.fround
const controls = { sex: 1, size: 1, softness: 0.49, weight: 0.5 } as const

test('softness and gravity have distinct rounding and clamp boundaries', () => {
  expect(makerBustResponse(controls)).toEqual({
    damping: f(0.1),
    elasticity: f(0.15),
    stiffness: f(0.1),
    gravity: [0, f(-0.0006125), 0],
  })
  expect(makerBustResponse({ ...controls, size: 1.25, softness: 1.25, weight: 1.25 })).toEqual({
    damping: f(0.1),
    elasticity: f(0.05),
    stiffness: f(0.01),
    gravity: [0, -0.00390625, 0],
  })
  expect(makerBustResponse({ ...controls, softness: -0.5, weight: 0.25 })).toEqual({
    damping: f(0.2),
    elasticity: f(0.2),
    stiffness: 1,
    gravity: [0, f(0.0003125), 0],
  })
  expect(makerBustResponse({ ...controls, size: 0.23, softness: 1.25, weight: -0.25 })).toEqual({
    damping: f(0.140499994),
    elasticity: f(0.17025),
    stiffness: f(0.46449998),
    gravity: [0, 0, 0],
  })
  expect(makerBustResponse({ ...controls, size: 0.01, softness: 0.01 }).gravity[1]).toBe(
    f(-0.000000125),
  )
  expect(() => makerBustResponse({ ...controls, size: Infinity })).toThrow('control')
  expect(() => makerBustResponse({ ...controls, weight: NaN })).toThrow('control')
})

test('binds motion roots independently of particle parents and retains zero-length tips', async () => {
  const { nodes, dynamics } = await dynamicsFixture()
  const body = { dynamics, range: dynamics[0]!.range }
  const before = structuredClone(dynamics)
  const profiles = makerDynamicProfiles(nodes, body, controls)
  const [hip, chest] = profiles
  expect(profiles.every((c) => c.enabled)).toBe(true)
  expect(nodes[hip!.root]!.name).toBe('cf_d_siri01_L')
  const chain = hip!.profiles[0]!.particles
  expect(nodes[chain[0]!.bone!]!.name).toBe('cf_d_siri01_R')
  expect(nodes[chain[1]!.reference!]!.name).toBe('cf_j_siri_R_01')
  expect(chain.map((p) => p.parent)).toEqual([-1, 0, 1])
  expect(chain[2]).toMatchObject({ bone: null, reference: null, offset: [0, 0, 0], damping: 0.25 })
  expect(chain[1]).toMatchObject({ rotate: true, limit: true, minimum: [-1, -2, -3], crush: true })
  const normal = chest!.profiles[0]!
  expect(normal.particles).toHaveLength(4)
  for (const p of normal.particles) expect(p.stiffness).toBe(f(0.1))
  expect(normal.particles.at(-1)).toMatchObject({ bone: null, parent: 2, inert: 0.125 })
  expect(chest!.profiles[1]!.particles[0]!.stiffness).toBe(0.125)
  expect(chest!.profiles[1]!.particles.at(-1)).toMatchObject({ offset: [1, 0, 0], stiffness: 0.75 })
  const male = makerDynamicProfiles(nodes, body, { ...controls, sex: 0, size: 0, softness: 0 })
  expect(male.map((c) => c.enabled)).toEqual([false, true, false, true])
  expect(male[1]!.profiles[0]!.particles[0]!.stiffness).toBe(f(0.982))
  expect(normal.particles[0]!.stiffness).toBe(f(0.1))
  expect(dynamics).toEqual(before)
})

test('rejects mixed file versions and unresolved or ambiguous references', async () => {
  const { nodes, dynamics } = await dynamicsFixture()
  const range = dynamics[0]!.range
  const body = { dynamics, range }
  const missing = nodes.find((n) => n.name === 'cf_j_bust03_R_01')!
  expect(() => makerDynamicProfiles([...nodes, missing], body, controls)).toThrow('transform')
  expect(() =>
    makerDynamicProfiles(
      nodes.map((n) => (n === missing ? { ...n, name: 'Missing' } : n)),
      body,
      controls,
    ),
  ).toThrow('transform')
  expect(() =>
    makerDynamicProfiles(
      nodes,
      { dynamics, range: { ...range, version: range.version + 'x' } },
      controls,
    ),
  ).toThrow()
})

test('reads physical controls from the live card, history and reopened copy', async () => {
  const w = new Workspace()
  expect(() => makerDynamicState(w)).toThrow('selection')
  const asset = await inspectMember(sampleCard('KK', true), 'Source.png')
  w.add([asset])
  const initial = { sex: 1, size: 0.5, softness: 0.375, weight: 0.625 }
  expect(makerDynamicState(w)).toEqual(initial)
  w.begin('body.bustSoftness')
  w.move(0.875)
  expect(makerDynamicState(w)).toEqual({ ...initial, softness: 0.875 })
  w.cancel()
  expect(makerDynamicState(w)).toEqual(initial)
  w.commitFields([
    { field: 'b4', value: 1.25 },
    { field: 'body.bustWeight', value: 0.25 },
  ])
  const edited = { ...initial, size: 1.25, weight: 0.25 }
  expect(makerDynamicState(w)).toEqual(edited)
  w.undo()
  expect(makerDynamicState(w)).toEqual(initial)
  w.redo()
  const { copy } = await prepareCopy(asset.source, w.selected!.writes)
  const reopened = new Workspace()
  reopened.add([await inspectMember(new Uint8Array(await copy.arrayBuffer()), 'Copy.png')])
  expect(makerDynamicState(reopened)).toEqual(edited)
  const missing = new Workspace()
  missing.add([await inspectMember(sampleCard(), 'Incomplete.png')])
  expect(() => makerDynamicState(missing)).toThrow('dynamics control')
})
