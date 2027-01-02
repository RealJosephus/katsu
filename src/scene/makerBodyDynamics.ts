import type { MakerIdle } from '../assets/makerIdle'
import { transformRotation, type Vector } from '../assets/transforms'
import { ikFromTo, ikProduct } from './ikRotation'
import { ikSpace, type IkSpace } from './ikSpace'
import { add, magnitude, scale, subtract } from './lookMath'
import {
  makerDynamicProfiles,
  type MakerDynamicProfiles,
  type MakerDynamicControls,
} from './makerDynamicProfiles'
import { advanceMakerParticles, type MakerParticleState } from './makerParticles'
import { makerParticleSpace } from './makerParticleSpace'
import type { MakerNode } from './makerPose'

type Chain = MakerDynamicProfiles[number]
const zero: Vector = [0, 0, 0]

/** The late pass samples each live reference, including its rotation and
 * scale. The simulation history survives this transform reset. */
function restore(chain: Chain, local: Float64Array) {
  for (const p of chain.profiles[chain.selected]!.particles) {
    if (p.bone === null) continue
    const start = p.reference * 10
    const k = p.bone * 10
    local.set(local.subarray(start, start + 10), k)
    local.set(
      transformRotation([
        Math.fround(local[k + 3]!),
        Math.fround(local[k + 4]!),
        Math.fround(local[k + 5]!),
        Math.fround(local[k + 6]!),
      ]),
      k + 3,
    )
  }
}

function particleOffset(chain: Chain, space: IkSpace, index: number) {
  const { particles } = chain.profiles[chain.selected]!
  const p = particles[index]!
  const parent = particles[p.parent]
  return parent && p.reference !== null
    ? space.inversePoint(parent.reference!, space.worldPosition(p.reference))
    : zero
}

export function resetMakerParticles(
  chain: Chain,
  space: IkSpace,
  remainder = 0,
): MakerParticleState {
  const profile = chain.profiles[chain.selected]!
  const particles = profile.particles.map((p, index) => {
    const parent = profile.particles[p.parent]
    const position =
      p.bone === null ? space.worldPoint(parent!.bone!, p.offset) : space.worldPosition(p.bone)
    const local = particleOffset(chain, space, index)
    return { local, position, previous: position }
  })
  return { root: space.worldPosition(chain.root), remainder, particles }
}

export function applyMakerParticles(chain: Chain, state: MakerParticleState, space: IkSpace) {
  const profile = chain.profiles[chain.selected]!
  for (let i = 1; i < profile.particles.length; i++) {
    const p = profile.particles[i]!
    const q = profile.particles[p.parent]!
    const s = state.particles[i]!
    if (q.rotate) {
      const offset = p.bone === null ? p.offset : s.local
      const axis = space.worldDirection(q.bone!, offset)
      const point =
        magnitude(offset) > 0 ? add(s.position, scale(axis, Math.fround(q.length - 1))) : s.position
      const aim = subtract(point, state.particles[p.parent]!.position)
      const delta = ikFromTo(axis, aim)
      space.setRotation(q.bone!, ikProduct(delta, space.worldRotation(q.bone!)))
    }
    if (p.bone !== null) space.setPosition(p.bone, s.position)
  }
}

export function stepMakerBodyChain(
  nodes: readonly MakerNode[],
  chain: Chain,
  local: Float64Array,
  seconds: number,
  previous?: MakerParticleState,
) {
  const space = ikSpace(nodes, local)
  restore(chain, local)
  const pose = makerParticleSpace(nodes, local, space)
  const frame = {
    root: space.worldPosition(chain.root),
    scale: pose.scale(chain.root),
    bones: chain.profiles[chain.selected]!.particles.flatMap((p) =>
      p.bone === null ? [] : [pose.bone(p.bone)],
    ),
  }
  const state = advanceMakerParticles(
    chain,
    frame,
    previous ?? resetMakerParticles(chain, space),
    seconds,
  )
  applyMakerParticles(chain, state, space)
  return state
}

export type MakerDynamicsState = ReadonlyMap<bigint, MakerParticleState>

/** Cache only the binding and parameter profiles. All frame history
 * belongs to the caller, including the fractional time on each chain. */
export function bindMakerBodyDynamics(
  nodes: readonly MakerNode[],
  body: Pick<MakerIdle['body'], 'range' | 'dynamics'>,
  sex: 0 | 1,
) {
  let binding: { controls: MakerDynamicControls; chains: MakerDynamicProfiles } | undefined
  function resolve(controls: MakerDynamicControls, previous?: MakerDynamicsState) {
    if (controls.sex !== sex) throw new Error('Invalid Maker dynamics input')
    if (
      !binding ||
      binding.controls.size !== controls.size ||
      binding.controls.softness !== controls.softness ||
      binding.controls.weight !== controls.weight
    ) {
      const chains = makerDynamicProfiles(nodes, body, controls).filter((c) => c.enabled)
      if (
        !chains.length ||
        chains.some(
          (c) =>
            c.selected !== 0 || c.profiles[c.selected]!.particles.some((p) => p.limit || p.crush),
        )
      )
        throw new Error('Unsupported Maker body dynamics')
      binding = { controls: { ...controls }, chains }
    }
    const { chains } = binding
    if (
      previous &&
      (previous.size !== chains.length ||
        chains.some(
          (c) => previous.get(c.id)?.particles.length !== c.profiles[c.selected]!.particles.length,
        ))
    )
      throw new Error('Mismatched Maker particle history')
    return chains
  }

  /** Awake seeds world positions on the unshaped prefab. The body update
   * rebuilds only the bust offsets, before IK, preserving both positions
   * and the fixed-step remainder even when a shape value is set twice. */
  function refreshBust(
    local: Float64Array,
    controls: MakerDynamicControls,
    previous?: MakerDynamicsState,
  ): MakerDynamicsState {
    const chains = resolve(controls, previous)
    const space = ikSpace(nodes, local)
    const prefab = previous
      ? undefined
      : ikSpace(nodes, Float64Array.from(nodes.flatMap((node) => Array.from(node.local))))
    const result = new Map<bigint, MakerParticleState>()
    for (const chain of chains) {
      const state = previous?.get(chain.id) ?? resetMakerParticles(chain, prefab!)
      if (!chain.bust) {
        result.set(chain.id, state)
        continue
      }
      // Some reference points descend from a driven joint. Restore the
      // entire branch before measuring any of the new offsets.
      restore(chain, local)
      const particles = state.particles.map((particle, i) => ({
        ...particle,
        local: particleOffset(chain, space, i),
      }))
      result.set(chain.id, { ...state, particles })
    }
    return result
  }

  function simulate(
    local: Float64Array,
    controls: MakerDynamicControls,
    seconds: number,
    previous?: MakerDynamicsState,
  ) {
    if (!Number.isFinite(Math.fround(seconds)) || seconds < 0)
      throw new Error('Invalid Maker dynamics input')
    const chains = resolve(controls, previous)
    const result = new Map<bigint, MakerParticleState>()
    for (const chain of chains)
      result.set(
        chain.id,
        stepMakerBodyChain(nodes, chain, local, seconds, previous?.get(chain.id)),
      )
    return result
  }
  return Object.assign(simulate, { refreshBust })
}
