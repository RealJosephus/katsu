import type { MakerIdle } from '../assets/makerIdle'
import type { Vector } from '../assets/transforms'
import { assertOrigin } from '../io/source'
import { clamp } from './lookMath'
import { makerBodyPaths } from './makerIdle'
import { makerLerp } from './makerMath'
import type { MakerNode } from './makerPose'

export interface MakerDynamicControls {
  readonly sex: 0 | 1
  readonly size: number
  readonly softness: number
  readonly weight: number
}

const f = Math.fround
const zero: Vector = [0, 0, 0]

/** The softness curve adds its bias before storing the float. Gravity
 * stores the half product separately and clamps only the weight slider. */
export function makerBustResponse({ size, softness, weight }: MakerDynamicControls) {
  const product = f(size) * f(softness)
  if (![f(size), f(softness), f(weight), f(product / 2)].every(Number.isFinite))
    throw new Error('Invalid Maker dynamics control')
  const amount = clamp(f(product + f(0.01)))
  const curve = (a: number, b: number, c: number) =>
    amount < 0.5 ? makerLerp(a, b, amount * 2) : makerLerp(b, c, (amount - 0.5) * 2)
  const gravity: Vector = [0, f(makerLerp(0, -0.005, weight) * f(product / 2)), 0]
  return {
    gravity,
    damping: curve(0.2, 0.1, 0.1),
    elasticity: curve(0.2, 0.15, 0.05),
    stiffness: curve(1, 0.1, 0.01),
  }
}

/** Resolve the complete set of particle profiles on bind or a body edit.
 * Bone indices address the skeleton. Each parent index is local to the
 * particle chain and can skip intermediate shape transforms. */
export function makerDynamicProfiles(
  nodes: readonly MakerNode[],
  body: Pick<MakerIdle['body'], 'range' | 'dynamics'>,
  controls: MakerDynamicControls,
) {
  if (controls.sex !== 0 && controls.sex !== 1) throw new Error('Invalid Maker dynamics profile')
  const { gravity, ...response } = makerBustResponse(controls)
  const slots = makerBodyPaths(nodes)
  function resolve(path: string) {
    const i = slots.get(path)
    if (!path || i === undefined || i < 0)
      throw new Error('Unmatched Maker dynamics transform: ' + path)
    return i
  }
  return body.dynamics.map((chain) => {
    assertOrigin(body.range, chain.range)
    const { bones, patterns, enabled, bust, root, gravity: initialGravity, ...settings } = chain
    const targets = bones.map(resolve)
    const profiles = patterns.map((pattern, i) => {
      const update = bust && i === 0
      const override = update ? response : undefined
      const particles = pattern.parameters.map((p, j) => ({
        ...p,
        parent: j - 1,
        bone: targets[j]!,
        reference: resolve(p.reference),
        offset: zero,
        damping: clamp(p.damping),
        elasticity: clamp(p.elasticity),
        stiffness: clamp(p.stiffness),
        inert: clamp(p.inert),
        length: Math.max(0, p.length),
        radius: Math.max(0, p.radius),
        ...override,
      }))
      // A zero offset still contributes a particle, including on the hip chains.
      const end = pattern.end
      const terminal = {
        parent: particles.length - 1,
        bone: null,
        reference: null,
        offset: end.offset,
        rotate: false,
        damping: clamp(end.damping),
        elasticity: clamp(end.elasticity),
        stiffness: clamp(end.stiffness),
        inert: clamp(end.inert),
        length: 1,
        radius: 0,
        limit: false,
        minimum: zero,
        maximum: zero,
        minLength: 0,
        maxLength: 0,
        crush: false,
        minArea: 0,
        maxArea: 0,
        minExpansion: 0,
        maxExpansion: 0,
        ...override,
      }
      return {
        name: pattern.name,
        gravity: update ? gravity : pattern.gravity,
        particles: [...particles, terminal],
      }
    })
    return {
      ...settings,
      bust,
      root: resolve(root),
      enabled: enabled && (bust || controls.sex === 1),
      gravity: bust ? gravity : initialGravity,
      profiles,
    }
  })
}

export type MakerDynamicProfiles = ReturnType<typeof makerDynamicProfiles>
