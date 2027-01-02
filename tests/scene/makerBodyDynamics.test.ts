import { expect, test } from 'vitest'
import { ikSpace } from '../../src/scene/ikSpace'
import { makerParticleSpace } from '../../src/scene/makerParticleSpace'
import { bindMakerBodyDynamics } from '../../src/scene/makerBodyDynamics'
import { makerBodyTilt } from '../../src/scene/makerRotation'
import { dynamicsFixture } from '../assets/dynamicsFixture'

const controls = { sex: 1, size: 0.75, softness: 0.5, weight: 0.25 } as const

async function fixture() {
  const { nodes, dynamics } = await dynamicsFixture()
  const byName = (name: string) => nodes.findIndex((n) => n.name === name)
  for (const chain of dynamics) {
    chain.force = [0, 0, 0]
    chain.gravity = [0, 0, 0]
    for (const profile of chain.patterns) {
      for (const row of profile.parameters) {
        row.limit = false
        row.crush = false
        row.radius = 0
        row.minLength = row.maxLength = 0
        row.length = 1
      }
    }
    for (const [i, path] of chain.bones.entries()) {
      const name = path.split('/').at(-1)!
      nodes[byName(name)]!.local[2] = i ? 0.5 : 0
      if (i) nodes[byName(name + '_01')]!.local[2] = 0.5
    }
  }
  const body = { dynamics, range: dynamics[0]!.range }
  return { nodes, body, byName, basis: () => Float64Array.from(nodes.flatMap((n) => [...n.local])) }
}

test('replays from the reference transforms and carries the simulation independently of the input pose', async () => {
  const { nodes, body, basis, byName } = await fixture()
  const solve = bindMakerBodyDynamics(nodes, body, 1)
  const source = basis()
  const k = 10 * byName('cf_j_bust02_R')
  source[k + 1] = 20
  const first = solve(source, controls, 1 / 24)
  expect(first.size).toBe(4)
  expect(source[k + 1]).toBeLessThan(0)
  expect(source[k + 1]).toBeGreaterThan(-0.01)
  const saved = structuredClone(first)
  const next = basis()
  solve(next, controls, 1 / 24, first)
  expect(next[k + 1]).toBeLessThan(source[k + 1]!)
  expect(first).toEqual(saved)
  const fresh = basis()
  expect(solve(fresh, controls, 1 / 24)).toEqual(saved)
  expect(fresh).toEqual(source)
  const still = basis()
  solve(still, { ...controls, weight: 0 }, 1 / 24)
  expect(still[k + 1]).toBe(0)
  expect(still[10 * byName('cf_j_bust02_R_01') + 1]).toBe(0)
})

test('filters inactive chains and rejects incompatible bindings and history', async () => {
  const { nodes, body, basis, byName } = await fixture()
  const solve = bindMakerBodyDynamics(nodes, body, 0)
  const local = basis(),
    male = { ...controls, sex: 0 } as const
  const hip = 10 * byName('cf_j_siri_R')
  local[hip] = 0.75
  const result = solve(local, male, 1 / 24)
  expect(result.size).toBe(2)
  expect(local[hip]).toBe(0.75)
  expect(() => solve(local, controls, 0)).toThrow('input')
  expect(() => solve(local, male, 0, new Map())).toThrow('history')
  const wrong = new Map(result)
  wrong.delete(body.dynamics[1]!.id)
  wrong.set(1n, result.get(body.dynamics[1]!.id)!)
  expect(() => solve(local, male, 0, wrong)).toThrow('history')
  body.dynamics[1]!.patterns[0]!.parameters[0]!.limit = true
  expect(() => bindMakerBodyDynamics(nodes, body, 0)(local, male, 0)).toThrow('Unsupported')
})

test('seeds the prefab before the first shape pass and refreshes offsets without clearing motion', async () => {
  const { nodes, body, basis, byName } = await fixture()
  const solve = bindMakerBodyDynamics(nodes, body, 1)
  const local = basis()
  const driven = byName('cf_j_bust02_L') * 10
  const reference = byName('cf_j_bust02_L_01') * 10
  const hip = byName('cf_j_siri_L') * 10
  const id = body.dynamics[1]!.id
  local[1] = 2
  local[driven + 2] = 8
  local[reference + 2] = 0.75
  local[hip + 2] = 9
  const loaded = solve.refreshBust(local, controls)
  expect(local[driven + 2]).toBe(0.75)
  expect(local[hip + 2]).toBe(9)
  const left = loaded.get(id)!
  expect(left.root).toEqual([0, 0, 0])
  expect(left.particles[1]).toEqual({
    position: [0, 0, 0.5],
    previous: [0, 0, 0.5],
    local: [0, 0, 0.75],
  })
  expect(left.particles[2]!.local).toEqual([0, 0, 0.5])
  const moving = solve(local, controls, 1 / 20, loaded)
  const saved = structuredClone(moving)
  const old = moving.get(id)!
  expect(old.remainder).toBeGreaterThan(0)
  expect(old.particles[1]!.position).not.toEqual(old.particles[1]!.previous)
  local[reference + 2] = 0.25
  const update = solve.refreshBust(local, controls, moving)
  const next = update.get(id)!
  expect(next.remainder).toBe(old.remainder)
  expect(next.root).toEqual(old.root)
  expect(next.particles[1]).toEqual({ ...old.particles[1], local: [0, 0, 0.25] })
  expect(next.particles[2]!.local).toEqual([0, 0, 0.5])
  expect(update.get(body.dynamics[0]!.id)).toEqual(moving.get(body.dynamics[0]!.id))
  expect(moving).toEqual(saved)
  const broken = new Map(moving)
  broken.set(id, { ...old, particles: [] })
  expect(() => solve.refreshBust(local, controls, broken)).toThrow('history')
})

test('inverse point conversion rounds both reciprocal refinements before scaling', () => {
  const basis = Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1.03125, -0.5625, 0.6875)
  const local = Float64Array.from(basis)
  const space = ikSpace([{ name: 'Root', parent: -1, local: basis }], local)
  expect(space.inversePoint(0, [1, 1, 1])).toEqual([
    0.9696969389915466, -1.777777910232544, 1.4545453786849976,
  ])
  local.set([1.01, 1.05, 1.125], 7)
  expect(space.inversePoint(0, [1, 1, 1])).toEqual([
    0.9900990724563599, 0.9523809552192688, 0.888888955116272,
  ])
  local.set([0, -1e-10, 1e-10], 7)
  expect(space.inversePoint(0, [1, 2, 3])).toEqual([1, 2, 3])
  local[7] = Infinity
  expect(() => space.inversePoint(0, [1, 2, 3])).toThrow('scale')
})

test('point conversion preserves signed binary scales while direction ignores them', () => {
  const nodes = [
    { parent: -1, name: 'Base', local: Float32Array.of(1, 2, 3, 0, 0, 0, 1, 0.5, -2, 4) },
    { parent: 0, name: 'Joint', local: Float32Array.of(1, 0, 0, 0, 0, 0, 1, 1, 1, 1) },
  ]
  const local = Float64Array.from(nodes.flatMap((n) => [...n.local]))
  const space = ikSpace(nodes, local)
  expect(space.inversePoint(1, [2, 4, 5])).toEqual([1, -1, 0.5])
  expect(space.worldPoint(1, [1, -1, 0.5])).toEqual([2, 4, 5])
  expect(space.worldDirection(1, [1, -1, 0.5])).toEqual([1, -1, 0.5])
  const particle = makerParticleSpace(nodes, local, space)
  expect(particle.scale(1)).toBe(0.5)
  local.set(makerBodyTilt(13, 40), 3)
  local.set(makerBodyTilt(-32, 11), 13)
  const v = space.worldDirection(1, [0.125, 0, -0.625])
  expect(v).toEqual([-0.37217116355895996, -0.20030534267425537, -0.47709161043167114])
  local.set([1.25, 2, 0.75], 7)
  expect(space.worldDirection(1, [0.125, 0, -0.625])).toEqual(v)
  expect(particle.bone(1).rows.some((row) => row[1] !== 0)).toBe(true)
})
