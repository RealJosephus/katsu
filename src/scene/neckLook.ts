import type { MakerNeckRig } from '../assets/makerNeck'
import { multiplyRotation, type Quaternion, type Vector } from '../assets/transforms'
import { studioCurve } from '../timeline/studioCurve'
import { slerp } from '../timeline/property'
import {
  angleAround,
  axisAngle,
  clamp,
  cross,
  dot,
  forward,
  inverse,
  lerp,
  magnitude,
  normalized,
  right,
  rotate,
  scale,
  subtract,
  unitRotation,
  up,
} from './lookMath'

const f = Math.fround
type NeckMode = MakerNeckRig['states'][number]
type Rotations = readonly [Quaternion, Quaternion]
type Angles = { readonly yaw: number; readonly pitch: number }

interface Frame {
  readonly position: Vector
  readonly rotation: Quaternion
}

export interface NeckFrame {
  readonly base: Frame
  readonly aim: Frame
  readonly head: Quaternion
  readonly parent: Quaternion
  readonly headReference: Quaternion
}

// Unity 5 switches to a normalized linear blend at this dot product.
// Keep this threshold local to Maker, separate from timeline interpolation.
export function blendTurn(a: Quaternion, b: Quaternion, t: number): Quaternion {
  const cosine = f(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
  if (Math.abs(cosine) < f(0.95)) return unitRotation(slerp(a, b, t))
  const u = cosine < 0 ? -t : t
  const component = (i: 0 | 1 | 2 | 3) => (1 - t) * a[i] + u * b[i]
  return unitRotation([component(0), component(1), component(2), component(3)])
}

export function turnBetween(from: Vector, to: Vector): Quaternion {
  const length = magnitude(to)
  if (length < f(1e-5)) return [0, 0, 0, 1]
  const a = normalized(from),
    b = scale(to, 1 / length)
  const cosine = dot(a, b)
  if (cosine > f(1 - 1e-6)) return [0, 0, 0, 1]
  if (cosine < f(-1 + 1e-6)) return axisAngle(cross(Math.abs(a[1]) < 0.9 ? up : right, a), 180)
  const axis = cross(a, b)
  return axisAngle(axis, (Math.atan2(magnitude(axis), cosine) * 180) / Math.PI)
}

/** The limit gate is measured at the spine reference, but alignment is
 * measured from the aim point on the moving head. */
function targetAngles({ base, aim, head }: NeckFrame, target: Vector): Angles {
  const align = turnBetween(rotate(aim.rotation, forward), subtract(target, aim.position))
  const facing = rotate(multiplyRotation(align, head), forward)
  const front = rotate(base.rotation, forward)
  const vertical = rotate(base.rotation, up)
  const yaw = angleAround(front, facing, vertical)
  const turned = rotate(multiplyRotation(axisAngle(vertical, yaw), base.rotation), forward)
  return { yaw, pitch: angleAround(turned, facing, cross(vertical, turned)) }
}

function pastLimit(base: Frame, target: Vector, mode: NeckMode, broken: boolean) {
  const front = rotate(base.rotation, forward),
    delta = subtract(target, base.position)
  const margin = broken ? 0 : mode.margin
  return (
    Math.abs(angleAround(front, delta, rotate(base.rotation, up))) >
      mode.horizontalLimit + margin ||
    Math.abs(angleAround(front, delta, rotate(base.rotation, right))) > mode.verticalLimit + margin
  )
}

function atAim({ base, aim }: NeckFrame, target: Vector) {
  const delta = subtract(target, aim.position)
  if (!magnitude(delta)) return true
  // In the lower rear wedge between aim and reference, retain the turn.
  // Both comparisons use the same (positive) axis scales.
  const relative = inverse(base.rotation)
  const [x, y, z] = rotate(relative, delta)
  if (y >= 0 || z >= 0) return false
  const side = rotate(relative, subtract(base.position, aim.position))[0]
  return side < 0 ? side < x && x < 0 : side > x && x > 0
}

function avert({ yaw, pitch }: Angles, oldYaw: number, mode: NeckMode): Angles {
  const maximum = f(mode.neck.maximum + mode.head.maximum)
  const minimum = f(mode.neck.minimum + mode.head.minimum)
  const positive =
    yaw <= oldYaw ? yaw <= maximum - mode.away || yaw < 0 : yaw < minimum + mode.away && yaw <= 0
  return { yaw: positive ? maximum : minimum, pitch: -pitch }
}

function distribute(total: Angles, mode: NeckMode): readonly [Angles, Angles] {
  function limit({ yaw, pitch }: Angles, limits: NeckMode['head']): Angles {
    return {
      yaw: clamp(yaw, limits.minimum, limits.maximum),
      pitch: clamp(pitch, limits.up, limits.down),
    }
  }
  // The head takes its full share before either bone is smoothed.
  const head = limit(total, mode.head)
  return [
    limit({ yaw: f(total.yaw - head.yaw), pitch: f(total.pitch - head.pitch) }, mode.neck),
    head,
  ]
}

function joint(angles: Angles, reference: Quaternion): Quaternion {
  const yaw = axisAngle(up, angles.yaw),
    pitch = axisAngle(right, angles.pitch)
  return unitRotation(multiplyRotation(reference, multiplyRotation(yaw, pitch)))
}

const zero: Angles = { yaw: 0, pitch: 0 }

/** Bind once per actor. Feed a fresh animated pose on every step, then
 * rebuild the target frame with the requested pair of local rotations. */
export function createNeckLook(rig: Pick<MakerNeckRig, 'curve' | 'duration' | 'blend' | 'states'>) {
  const transition = studioCurve(rig.curve)
  const broken = new Set<number>()
  let lastType = 0
  let elapsed = rig.duration
  let angles: readonly [Angles, Angles] = [zero, zero]
  let fixed: Rotations | undefined
  let start: Rotations | undefined
  let source: Rotations | undefined

  return (
    pattern: number,
    position: Vector,
    seconds: number,
    animation: Rotations,
    sample: (input: Rotations) => NeckFrame,
  ) => {
    const mode = rig.states[pattern]
    if (!mode || ![0, 1, 2].includes(mode.lookType)) throw new Error('Unsupported Maker neck mode')
    if (
      !Number.isFinite(f(seconds)) ||
      seconds < 0 ||
      !position.every((n) => Number.isFinite(f(n)))
    )
      throw new RangeError('Invalid Maker neck input')
    const tracking = mode.lookType === 1
    const animated = mode.lookType === 0
    const changed = lastType !== mode.lookType
    const from = changed ? (fixed ?? animation) : (start ?? animation)
    const time = clamp(f((changed ? 0 : elapsed) + f(seconds)), 0, rig.duration)
    const blend = clamp(transition(f(time / rig.duration)))
    const input = tracking && fixed ? fixed : animation
    const frame = sample(input)
    const outside = !animated && pastLimit(frame.base, position, mode, broken.has(pattern))
    const hold = tracking && !outside && atAim(frame, position)
    let goal = outside ? zero : targetAngles(frame, position)
    if (!outside && mode.lookType === 2) goal = avert(goal, f(angles[0].yaw + angles[1].yaw), mode)
    const desired = distribute(goal, mode)
    const weight = f(f(seconds) * mode.speed)
    function approach(i: 0 | 1): Angles {
      if (hold) return angles[i]
      if (animated) return desired[i]
      return {
        yaw: lerp(angles[i].yaw, desired[i].yaw, weight),
        pitch: lerp(angles[i].pitch, desired[i].pitch, weight),
      }
    }
    const next = [approach(0), approach(1)] as const
    const reference = multiplyRotation(inverse(frame.parent), frame.base.rotation)
    const target: Rotations = animated
      ? animation
      : [joint(next[0], reference), joint(next[1], frame.headReference)]
    const backup = tracking ? animation : (source ?? animation)
    function final(i: 0 | 1) {
      if (seconds === 0) return input[i]
      const to =
        animated || hold || rig.blend === 1 ? target[i] : blendTurn(backup[i], target[i], rig.blend)
      return blendTurn(from[i], to, blend)
    }
    const rotations = [final(0), final(1)] as const
    start = from
    lastType = mode.lookType
    if (tracking) source = animation
    if (seconds > 0) {
      if (outside) broken.add(pattern)
      else broken.delete(pattern)
      angles = next
      fixed = target
    }
    elapsed = time
    return { goal, angles, rotations, elapsed, blend, outside, hold }
  }
}
