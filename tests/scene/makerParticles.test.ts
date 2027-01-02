import { expect, test } from 'vitest'
import type { Vector } from '../../src/assets/transforms'
import { makerDynamicProfiles } from '../../src/scene/makerDynamicProfiles'
import { advanceMakerParticles } from '../../src/scene/makerParticles'
import { dynamicsFixture } from '../assets/dynamicsFixture'

const zero: Vector = [0, 0, 0]
const right: Vector = [1, 0, 0]
const up: Vector = [0, 1, 0]
const rows = [right, up, [0, 0, 1]] as const
const frame = {
  root: zero,
  scale: 1,
  bones: [
    { position: zero, rows },
    { position: right, rows },
  ],
}
const state = {
  root: zero,
  remainder: 0,
  particles: [zero, right, right].map((position, i) => ({
    local: i === 1 ? right : zero,
    position,
    previous: position,
  })),
}

async function setup() {
  const { dynamics, nodes } = await dynamicsFixture()
  const profile = makerDynamicProfiles(
    nodes,
    { range: dynamics[0]!.range, dynamics },
    { sex: 1, size: 0.5, softness: 0.5, weight: 0.5 },
  )[0]!
  const chain = { ...profile, rate: 8, speed: 1, gravity: zero, force: zero }
  for (const p of chain.profiles[0]!.particles) {
    Object.assign(p, {
      limit: false,
      crush: false,
      damping: 0,
      elasticity: 0,
      stiffness: 0,
      inert: 0,
      minLength: 0,
      maxLength: 0,
    })
  }
  return chain
}

test('advancing the clock preserves remainders and clears excess time only at the step cap', async () => {
  const chain = await setup()
  const before = structuredClone(state)
  const a = advanceMakerParticles(chain, frame, state, 0.0625)
  expect(a.steps).toBe(0)
  expect(a.remainder).toBe(0.0625)
  const b = advanceMakerParticles(chain, frame, a, 0.25)
  expect(b.steps).toBe(2)
  expect(b.remainder).toBe(0.0625)
  const c = advanceMakerParticles(chain, frame, b, 0.375)
  expect(c.steps).toBe(3)
  expect(c.remainder).toBe(0)
  expect(advanceMakerParticles(chain, frame, state, 10)).toEqual(c)
  expect(state).toEqual(before)
})

test('inertia shifts both samples on short frames and only once across multiple steps', async () => {
  const chain = await setup()
  const second = chain.profiles[0]!.particles[1]!
  second.inert = 0.5
  second.maxLength = 1
  const shifted = { ...frame, root: right }
  for (const seconds of [0.03125, 0.125, 0.25]) {
    const result = advanceMakerParticles(chain, shifted, state, seconds)
    expect(result.particles[1]!.previous).toEqual([1.5, 0, 0])
    expect(result.particles[1]!.position).toEqual([1.5, 0, 0])
    expect(result.particles[2]!.position).toEqual([1.5, 0, 0])
  }
})

test('integration and projection distinguish length limits, elasticity, stiffness and weight', async () => {
  const chain = await setup()
  const second = chain.profiles[0]!.particles[1]!
  chain.force = right
  const change = () => advanceMakerParticles(chain, frame, state, 0.125).particles[1]!.position
  expect(change()).toEqual(right)
  second.maxLength = 0.25
  expect(change()).toEqual([1.5, 0, 0])
  second.maxLength = 1
  second.elasticity = 0.25
  expect(change()).toEqual([1.75, 0, 0])
  second.stiffness = 0.75
  expect(change()).toEqual([1.5, 0, 0])
  expect(advanceMakerParticles(chain, frame, state, 0.125, 0.5).particles[1]!.position).toEqual([
    1.25, 0, 0,
  ])
  chain.force = [-0.5, 0, 0]
  second.minLength = -0.25
  second.elasticity = 0
  // At length 0.5 the relative error is -1. The correction restores
  // 0.75 of the current length, keeping 0.125 of compression.
  expect(change()).toEqual([0.875, 0, 0])
})

test('restoring force uses the parent matrix with the simulated origin', async () => {
  const chain = await setup()
  const p = chain.profiles[0]!.particles[1]!
  p.elasticity = 1
  const rotated = {
    ...frame,
    bones: [{ position: zero, rows: [[0, -1, 0], right, [0, 0, 1]] as const }, frame.bones[1]!],
  }
  const next = advanceMakerParticles(chain, rotated, state, 0.125)
  expect(next.particles[1]!.position).toEqual(up)
  expect(next.particles[2]!.position).toEqual(up)
})

test('invalid history, time and unsupported constraints never advance a partial chain', async () => {
  const chain = await setup()
  for (const dt of [-1, NaN, Infinity])
    expect(() => advanceMakerParticles(chain, frame, state, dt)).toThrow('step')
  expect(() => advanceMakerParticles(chain, frame, { ...state, remainder: 0.125 }, 0)).toThrow(
    'step',
  )
  expect(() => advanceMakerParticles(chain, { ...frame, bones: [] }, state, 0)).toThrow('step')
  expect(() => advanceMakerParticles({ ...chain, enabled: false }, frame, state, 0)).toThrow('step')
  chain.profiles[0]!.particles[1]!.limit = true
  expect(() => advanceMakerParticles(chain, frame, state, 0)).toThrow('Unsupported')
})
