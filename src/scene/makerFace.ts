import type { bindMakerEyes } from './makerEyes'
import { tongueState } from '../formats/kk/patterns'
import type { FaceControl, FaceTarget, MakerFace } from '../assets/makerFace'
import { shapeEvaluator } from './shapes'

const f = Math.fround
const clamp = (v: number) => Math.max(0, Math.min(1, v))
const percent = (v: number) => Math.trunc(f(100 * clamp(v)))

export interface MakerExpression {
  readonly eyes: number
  readonly mouth: number
  readonly blink: boolean
  readonly eyePattern?: number
  readonly browPattern?: number
  readonly mouthPattern?: number
  /** Changing the slider after disabling blinks also sets a forced open rate. */
  readonly eyesLast: boolean
}
export interface MakerGaze {
  readonly horizontal: number
  readonly vertical: number
}
export type FaceAmounts = Readonly<Record<FaceControl, number>>
type Pattern = number | { readonly from: number; readonly to: number; readonly rate: number }
export type FacePatterns = Readonly<Record<FaceControl, Pattern>>

/** Each control has its own clock. Interrupting a transition starts from the
 * last requested pattern, even if it never reached full weight. */
export function createPatternBlend(initial: FaceAmounts) {
  const duration = f(0.15)
  const channel = (current: number) => {
    let previous = current,
      elapsed = duration
    return {
      select(next: number) {
        if (current === next) return
        previous = current
        current = next
        elapsed = 0
      },
      advance(delta: number): Pattern {
        if (elapsed < duration) elapsed = f(elapsed + delta)
        return elapsed >= duration
          ? current
          : { from: previous, to: current, rate: f(elapsed / duration) }
      },
      get active() {
        return elapsed < duration
      },
    }
  }
  const brows = channel(initial.brows),
    eyes = channel(initial.eyes),
    mouth = channel(initial.mouth)
  return {
    select(next: FaceAmounts) {
      brows.select(next.brows)
      eyes.select(next.eyes)
      mouth.select(next.mouth)
    },
    advance(seconds: number): FacePatterns {
      const dt = f(seconds)
      if (!Number.isFinite(dt) || seconds < 0) throw new RangeError('Invalid expression interval')
      return { brows: brows.advance(dt), eyes: eyes.advance(dt), mouth: mouth.advance(dt) }
    },
    get active() {
      return brows.active || eyes.active || mouth.active
    },
  }
}

export interface FaceDelta {
  readonly delta?: Float32Array
  readonly normalDelta?: Float32Array
}

/** Sample the current phase before advancing it. A closed hold lasts a
 * number of evaluations, while opening and closing use elapsed seconds. */
export function createMakerBlink({ frequency, speed }: MakerFace['blink'], random = Math.random) {
  let phase: 'idle' | 'closing' | 'opening' = 'idle'
  let deadline: number | undefined
  let duration = 0
  let hold = 0
  function schedule(now: number) {
    const slot = Math.floor(random() * frequency)
    return f(now + f(f(0.2) * f(f(slot / frequency) * frequency)))
  }
  function start(now: number) {
    duration = f(speed + f(f(0.05) * random()))
    deadline = f(now + duration)
  }
  return (seconds: number) => {
    const now = f(seconds)
    if (!Number.isFinite(now) || now < 0) throw new RangeError('Invalid Maker blink time')
    deadline ??= schedule(now)
    const remaining = Math.max(0, f(deadline - now))
    const rate =
      phase === 'idle'
        ? 1
        : phase === 'closing'
          ? clamp(f(remaining / duration))
          : clamp(f(1 - f(remaining / duration)))
    if (now > deadline) {
      switch (phase) {
        case 'idle':
          start(now)
          hold = 1 + Math.floor(random() * 3)
          phase = 'closing'
          break
        case 'closing':
          if (--hold === 0) {
            start(now)
            phase = 'opening'
          }
          break
        case 'opening':
          deadline = schedule(now)
          phase = 'idle'
      }
    }
    return rate
  }
}

/** The upper eyelid limit is independent of the displayed slider maximum.
 * Keep intermediate values in the source precision before truncation. */
export function faceAmounts(
  { up, down, side }: MakerFace['correction'],
  gaze: MakerGaze,
  state: MakerExpression,
  blinkRate: number,
): FaceAmounts {
  const { horizontal, vertical } = gaze
  if (![horizontal, vertical, state.eyes, state.mouth, blinkRate].every(Number.isFinite))
    throw new RangeError('Invalid Maker expression input')
  const curve = (angle: number, scale: number) => f(f(Math.sqrt(clamp(Math.abs(f(angle))))) * scale)
  const offset = f(curve(vertical, vertical > 0 ? up : -down) - curve(horizontal, side))
  const correction = Math.max(-Math.max(down, side), Math.min(up, offset))
  const limit = Math.min(f(0.92), f(state.eyes))
  const max = f(Math.min(f(1 - up), limit) + f(correction * f(1 - f(1 - limit))))
  const rate = state.blink ? blinkRate : state.eyesLast ? state.eyes : 1
  return {
    eyes: percent(f(max * f(rate))),
    brows: percent(state.blink ? f(blinkRate) : 1),
    mouth: percent(f(state.mouth)),
  }
}

export function faceWeights(target: FaceTarget, amounts: FaceAmounts, patterns: FacePatterns) {
  const weights = new Float32Array(target.shapes.channels.length)
  for (const binding of target.bindings) {
    const open = amounts[binding.control]
    // Round at the channel write. Narrowing the complement or the product
    // earlier changes the sum when several pairs share a channel.
    const add = (id: number, factor: number) => {
      const pair = binding.patterns[id]
      if (!pair) throw new RangeError('Missing ' + binding.control + ' expression pattern')
      weights[pair.close] = weights[pair.close]! + (100 - open) * factor
      weights[pair.open] = weights[pair.open]! + open * factor
    }
    const pattern = patterns[binding.control]
    if (typeof pattern === 'number') add(pattern, 1)
    else {
      add(pattern.from, 1 - pattern.rate)
      add(pattern.to, pattern.rate)
    }
  }
  return weights
}

export interface MakerFaceRig {
  readonly data: MakerFace
  /** Active mesh slot to local renderer PathID in this head archive. */
  readonly renderers: ReadonlyMap<number, bigint>
  /** Required for a frozen face, supplied per frame for live tracking. */
  readonly gaze?: MakerGaze
  readonly patterns: FaceAmounts
  /** Slots from the head and body assemblies can share the same mesh name. */
  readonly tongue?: { readonly head: number; readonly body: number }
}

/** Resolve the active renderer immediately. The two tongue meshes use
 * different bones and only the head mesh is a facial morph target. */
export function bindMakerPatterns(
  rig: MakerFaceRig,
  meshCount: number,
  initial: MakerExpression,
  eyes?: ReturnType<typeof bindMakerEyes>,
) {
  const { tongue } = rig
  if (tongue) {
    const id = rig.renderers.get(tongue.head)
    if (
      ![tongue.head, tongue.body].every((n) => Number.isInteger(n) && n >= 0 && n < meshCount) ||
      rig.renderers.has(tongue.body) ||
      !rig.data.targets.some(
        (t) => t.rendererId === id && t.bindings.some((b) => b.control === 'mouth'),
      )
    )
      throw new Error('Unmatched Maker tongue renderers')
  } else if (initial.mouthPattern !== undefined) throw new Error('Missing Maker tongue renderers')
  const hideHead = tongue && new Set([tongue.head])
  const hideBody = tongue && new Set([tongue.body])
  function selectEye(state: MakerExpression) {
    if (eyes) {
      if (state.eyePattern === undefined) throw new Error('Missing Maker eye selection')
      return eyes.select(state.eyePattern)
    }
    if (state.eyePattern) throw new Error('Missing Maker eye assembly')
  }
  let eye = selectEye(initial)
  const resolve = (state: MakerExpression) => ({
    eyes: eye?.pattern.morph ?? rig.patterns.eyes,
    brows: state.browPattern ?? rig.patterns.brows,
    mouth: state.mouthPattern ?? rig.patterns.mouth,
  })
  let current = resolve(initial)
  const blend = createPatternBlend(current)
  return {
    select(state: MakerExpression) {
      eye = selectEye(state)
      current = resolve(state)
      blend.select(current)
    },
    advance: blend.advance,
    get active() {
      return blend.active
    },
    get eye() {
      return eye
    },
    get hidden(): ReadonlySet<number> | undefined {
      return tongueState(current.mouth) ? hideHead : hideBody
    },
  }
}

/** Validate the assembled mesh order once. Return new deltas only for parts
 * whose effective weights changed. Inactive renderers have no mesh slot. */
export function bindMakerFace(
  rig: MakerFaceRig,
  meshes: readonly { readonly name: string; readonly positions: Float32Array }[],
) {
  const targets = new Map(rig.data.targets.map((t) => [t.rendererId, t]))
  const controls = new Set<FaceControl>()
  const parts = Array.from(rig.renderers, ([index, id]) => {
    const mesh = meshes[index],
      target = targets.get(id)
    if (
      !mesh ||
      !target ||
      mesh.name !== target.name ||
      mesh.positions.length !== target.positions.length ||
      mesh.positions.some((n, i) => n !== target.positions[i])
    )
      throw new Error('Unmatched Maker face mesh at slot ' + index)
    targets.delete(id)
    for (const binding of target.bindings) controls.add(binding.control)
    const evaluate = shapeEvaluator(mesh.positions.length / 3, target.shapes)
    return { index, target, evaluate }
  })
  if (controls.size !== 3) throw new Error('Incomplete Maker face assembly')
  let previous: FaceAmounts | undefined
  let lastPatterns: FacePatterns | undefined
  let result: ReadonlyMap<number, FaceDelta> = new Map()
  return (amounts: FaceAmounts, patterns: FacePatterns = rig.patterns) => {
    let next: Map<number, FaceDelta> | undefined
    for (const { index, target, evaluate } of parts) {
      if (
        target.bindings.every(
          ({ control }) =>
            previous?.[control] === amounts[control] &&
            lastPatterns?.[control] === patterns[control],
        )
      )
        continue
      next ??= new Map(result)
      next.set(index, evaluate(faceWeights(target, amounts, patterns)))
    }
    previous = amounts
    lastPatterns = patterns
    if (next) result = next
    return result
  }
}
