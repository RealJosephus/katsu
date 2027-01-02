import type { Vector } from '../assets/transforms'
import { add, magnitude, scale, subtract, vector } from './lookMath'
import type { MakerDynamicProfiles } from './makerDynamicProfiles'
import { makerLerp } from './makerMath'

type Chain = MakerDynamicProfiles[number]
type Particle = Chain['profiles'][number]['particles'][number]

const f = Math.fround
const zero: Vector = [0, 0, 0]

export interface MakerParticleFrame {
  readonly root: Vector
  readonly scale: number
  /** Positions and the three linear rows of each bone's local-to-world matrix,
   * in chain order after the reference pose has been restored. */
  readonly bones: readonly {
    readonly position: Vector
    readonly rows: readonly [Vector, Vector, Vector]
  }[]
}

export interface MakerParticleState {
  readonly root: Vector
  readonly remainder: number
  readonly particles: readonly {
    readonly local: Vector
    readonly position: Vector
    readonly previous: Vector
  }[]
}

function target(
  rows: MakerParticleFrame['bones'][number]['rows'],
  [x, y, z]: Vector,
  origin: Vector,
) {
  function row(i: number) {
    const r = rows[i]!
    return r[0] * x + r[1] * y + r[2] * z + origin[i]!
  }
  return vector(row(0), row(1), row(2))
}

function constrain(
  p: Particle,
  point: Vector,
  anchor: Vector,
  goal: Vector,
  rest: number,
  weight: number,
  advance: boolean,
) {
  const stiffness = makerLerp(1, p.stiffness, weight)
  if (advance && p.elasticity > 0) point = add(point, scale(subtract(goal, point), p.elasticity))
  if (stiffness > 0) {
    const delta = subtract(goal, point)
    const gap = magnitude(delta)
    const limit = f(rest * (1 - stiffness) * 2)
    if (gap > limit) point = add(point, scale(delta, f((gap - limit) / gap)))
  }
  const link = subtract(anchor, point)
  const distance = magnitude(link)
  if (distance > 0) {
    const error = f((distance - rest) / distance)
    const correction =
      error <= p.minLength ? error - p.minLength : error >= p.maxLength ? error - p.maxLength : 0
    if (correction) point = add(point, scale(link, f(correction)))
  }
  return point
}

/** Advance one enabled body component. The movement of its reference
 * frame only contributes to the first step. A short frame still transports
 * the particle history and enforces stiffness and length constraints. */
export function advanceMakerParticles(
  chain: Chain,
  frame: MakerParticleFrame,
  state: MakerParticleState,
  seconds: number,
  weight = 1,
) {
  const pattern = chain.profiles[chain.selected]
  const dt = f(seconds)
  const interval = f(1 / chain.rate)
  if (
    !chain.enabled ||
    !pattern ||
    !Number.isFinite(dt) ||
    !frame.root.every(Number.isFinite) ||
    !state.root.every(Number.isFinite) ||
    !frame.bones.length ||
    frame.bones.some(
      (b) => !b.position.every(Number.isFinite) || b.rows.some((r) => !r.every(Number.isFinite)),
    ) ||
    seconds < 0 ||
    !Number.isFinite(interval) ||
    interval <= 0 ||
    !Number.isInteger(chain.maxSteps) ||
    chain.maxSteps < 1 ||
    chain.maxSteps > 1024 ||
    !(weight > 0 && weight <= 1) ||
    !Number.isFinite(frame.scale) ||
    frame.scale < 0 ||
    !Number.isFinite(state.remainder) ||
    state.remainder < 0 ||
    state.remainder >= interval ||
    frame.bones.length + 1 !== pattern.particles.length ||
    state.particles.length !== pattern.particles.length
  )
    throw new Error('Invalid Maker particle step')
  const particles = state.particles.map((s, i) => {
    const p = pattern.particles[i]!
    if (
      p.parent !== i - 1 ||
      (p.bone === null) !== (i === frame.bones.length) ||
      p.limit ||
      p.crush ||
      !s.local.every(Number.isFinite) ||
      !s.position.every(Number.isFinite) ||
      !s.previous.every(Number.isFinite)
    )
      throw new Error('Unsupported Maker particle or history')
    return { ...s }
  })
  let remainder = f(state.remainder + dt)
  let steps = 0
  while (remainder >= interval) {
    remainder = f(remainder - interval)
    if (++steps === chain.maxSteps) {
      remainder = 0
      break
    }
  }
  const acceleration = scale(add(chain.gravity, chain.force), frame.scale)
  let motion = subtract(frame.root, state.root)
  const rest = pattern.particles.map((p, i) =>
    i === 0
      ? 0
      : p.bone === null
        ? f(magnitude(p.offset) * frame.scale)
        : magnitude(subtract(frame.bones[p.parent]!.position, frame.bones[i]!.position)),
  )
  for (let n = 0; n < Math.max(1, steps); n++) {
    for (let i = 0; i < particles.length; i++) {
      const s = particles[i]!
      const p = pattern.particles[i]!
      if (i === 0) {
        s.previous = s.position
        s.position = frame.bones[0]!.position
        continue
      }
      const carry = scale(motion, p.inert)
      if (steps) {
        const velocity = scale(subtract(s.position, s.previous), chain.speed)
        s.previous = add(s.position, carry)
        s.position = add(
          s.position,
          add(add(scale(velocity, f(1 - p.damping)), acceleration), carry),
        )
      } else {
        s.previous = add(s.previous, carry)
        s.position = add(s.position, carry)
      }
      const anchor = particles[p.parent]!.position
      const goal = target(frame.bones[p.parent]!.rows, p.bone === null ? p.offset : s.local, anchor)
      s.position = constrain(p, s.position, anchor, goal, rest[i]!, weight, steps > 0)
      if (!s.position.every(Number.isFinite) || !s.previous.every(Number.isFinite))
        throw new Error('Invalid Maker particle position')
    }
    motion = zero
  }
  return { root: frame.root, remainder, particles, steps }
}
