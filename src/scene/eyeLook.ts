import type { EyeMotion, MakerGazeRig } from '../assets/makerGaze'
import { multiplyRotation, type Quaternion, type Vector } from '../assets/transforms'
import {
  add,
  angle,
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
  planar,
  rotate,
  scale,
  subtract,
  unitRotation,
  up,
  vector,
} from './lookMath'
import { makerGazeRates } from './makerGaze'

const f = Math.fround
type Pair<T> = readonly [T, T]
export interface EyeFrame {
  readonly root: { readonly position: Vector; readonly rotation: Quaternion }
  readonly center: { readonly world: Float64Array; readonly rotation: Quaternion }
  readonly eyes: Pair<{ readonly position: Vector; readonly parent: Quaternion }>
}

export interface EyePose {
  readonly horizontal: number
  readonly vertical: number
  readonly up: Vector
  readonly rotation: Quaternion
}

type Calibration = Pick<
  MakerGazeRig,
  'spacing' | 'correct' | 'away' | 'references' | 'forward' | 'up'
>

function axis(m: Float64Array, i: number): Vector {
  return vector(m[i]!, m[i + 1]!, m[i + 2]!)
}

/** Place the two convergence points on a horizontal axis in world space.
 * Only their orientation ignores scale. The offsets inherit the entire
 * transformed eye-center basis, including nonuniform face adjustments. */
function convergence(center: EyeFrame['center'], target: Vector, spacing: number): Pair<Vector> {
  const { world, rotation } = center
  const x = axis(world, 0),
    y = axis(world, 4),
    z = axis(world, 8),
    origin = axis(world, 12)
  const normal = cross(x, y)
  const volume = dot(normal, z)
  if (!volume || !Number.isFinite(volume)) throw new Error('Singular Maker eye center')
  const depth = dot(normal, subtract(target, origin)) / volume
  const pivot = depth < 0.5 ? add(target, scale(z, 0.5 - depth)) : target
  const horizon = normalized(cross(up, normalized(subtract(pivot, origin))))
  // A vertical target leaves no azimuth. A zero forward vector gives
  // the identity orientation in the source LookRotation operation.
  const local = rotate(inverse(rotation), magnitude(horizon) ? horizon : [1, 0, 0])
  const offset = scale(
    add(add(scale(x, local[0]), scale(y, local[1])), scale(z, local[2])),
    spacing,
  )
  return [subtract(pivot, offset), add(pivot, offset)]
}

export function eyeTargets(rig: Calibration, state: EyeMotion, frame: EyeFrame, position: Vector) {
  if (state.lookType !== 1 && state.lookType !== 2)
    throw new RangeError('Unsupported Maker gaze mode')
  if (!position.every((n) => Number.isFinite(f(n))))
    throw new RangeError('Invalid Maker gaze target')
  const root = frame.root
  let away = state.lookType === 2
  let direction = subtract(position, root.position)
  if (away && magnitude(direction) < state.nearDistance) {
    direction = scale(normalized(direction), state.nearDistance)
    position = add(root.position, direction)
  }
  const facing = rotate(root.rotation, forward)
  // The field-of-view tests replace one world component with the corresponding
  // forward component. They are not yaw and pitch in the eye's local frame.
  const outside =
    angle([direction[0], facing[1], direction[2]], facing) > state.horizontalLimit ||
    angle([facing[0], direction[1], direction[2]], facing) > state.verticalLimit
  if (outside) {
    const front = rotate(multiplyRotation(root.rotation, axisAngle([1, 0, 0], 5)), forward)
    position = add(root.position, scale(front, state.frontDistance))
    away = false
  }
  const targets: Pair<Vector> =
    rig.correct && !away ? convergence(frame.center, position, rig.spacing) : [position, position]
  if (!targets.every((point) => point.every(Number.isFinite)))
    throw new RangeError('Invalid Maker convergence point')
  return { position, targets, away, outside }
}

function bend(degrees: number, state: EyeMotion) {
  const reduced = f(Math.max(0, Math.abs(degrees) - state.threshold))
  const magnitude = Math.max(
    f(reduced * Math.abs(state.multiplier)),
    f(Math.abs(degrees) - state.maxDifference),
  )
  return magnitude * (degrees < 0 ? -1 : 1) * (state.multiplier < 0 ? -1 : 1)
}

/** A single avoidance decision is made from the left eye, using the
 * mirrored interval for both eyes. The previous heading breaks ties. */
function avert(previous: number, desired: number, state: EyeMotion, amount: number): Pair<number> {
  const { maximum, minimum } = state.limits
  const relative = (v: number) => lerp(-1, 1, f((v + maximum) / (maximum - minimum)))
  const current = relative(previous),
    target = relative(desired)
  const difference = f(current - target)
  let result = current
  const hold = Math.abs(difference) >= amount
  if (!hold) {
    const subtractAmount = difference < 0 ? target >= -amount : difference > 0 && target > amount
    result = f(target + (subtractAmount ? -amount : amount))
  }
  const shared = lerp(-maximum, -minimum, f((result + 1) / 2))
  return [hold ? previous : shared, shared]
}

function tiltUp(previous: Vector, desired: Vector, forward: Vector, seconds: number) {
  const t = clamp(5 * seconds)
  const theta = Math.acos(clamp(dot(previous, desired), -1, 1))
  const sine = Math.sin(theta)
  const interpolated =
    sine > 1e-6
      ? add(
          scale(previous, Math.sin((1 - t) * theta) / sine),
          scale(desired, Math.sin(t * theta) / sine),
        )
      : add(scale(previous, 1 - t), scale(desired, t))
  return normalized(planar(interpolated, forward))
}

export function neutralEyes(rig: Calibration): Pair<EyePose> {
  const eye = (side: 0 | 1): EyePose => {
    const ref = rig.references[side]
    return {
      horizontal: 0,
      vertical: 0,
      up: rotate(inverse(ref.parent), rig.up),
      rotation: ref.original,
    }
  }
  return [eye(0), eye(1)]
}

/** Advance the controller from the previous completed frame. The two eyes
 * share a vertical material channel but keep separate local orientations. */
export function aimEyes(
  rig: Calibration,
  state: EyeMotion,
  frame: EyeFrame,
  goal: ReturnType<typeof eyeTargets>,
  previous: Pair<EyePose>,
  seconds: number,
) {
  if (!Number.isFinite(f(seconds)) || seconds < 0)
    throw new RangeError('Invalid Maker gaze interval')
  const weight = f(f(seconds) * state.speed)
  const { minimum, maximum, up: low, down: high } = state.limits
  let shared: Pair<number> | undefined
  function aim(side: 0 | 1): EyePose {
    const before = previous[side]
    if (!seconds) return before
    const ref = rig.references[side],
      eye = frame.eyes[side]
    const axisUp = rotate(inverse(ref.parent), rig.up)
    const axisForward = rotate(inverse(ref.parent), rig.forward)
    const axisRight = cross(axisUp, axisForward)
    const to = normalized(subtract(goal.targets[side], eye.position))
    const local = rotate(inverse(eye.parent), to)
    let yaw = bend(angleAround(axisForward, local, axisUp), state)
    let pitch = bend(angleAround(planar(local, axisUp), local, cross(axisUp, local)), state)
    yaw = side ? clamp(yaw, -maximum, -minimum) : clamp(yaw, minimum, maximum)
    pitch = clamp(pitch, low, high)
    if (goal.away) {
      shared ??= avert(before.horizontal, yaw, state, rig.away)
      yaw = shared[side]
      pitch = -pitch
    }
    const horizontal = lerp(before.horizontal, yaw, weight),
      vertical = lerp(before.vertical, pitch, weight)
    const turn = multiplyRotation(axisAngle(axisUp, horizontal), axisAngle(axisRight, vertical))
    const direction = normalized(rotate(turn, axisForward))
    const desired = normalized(planar(axisUp, direction))
    const next = tiltUp(before.up, desired, direction, seconds)
    // Complete the turn with roll about the new forward axis. Applying this
    // delta to the neutral rotation avoids accumulating the last frame's turn.
    const roll =
      (Math.atan2(dot(direction, cross(desired, next)), dot(desired, next)) * 180) / Math.PI
    const delta = multiplyRotation(axisAngle(direction, roll), turn)
    const rotation = unitRotation(multiplyRotation(delta, ref.original))
    if (!magnitude(next)) throw new Error('Degenerate Maker eye orientation')
    return { horizontal, vertical, up: next, rotation }
  }
  const eyes = [aim(0), aim(1)] as const
  const rates = makerGazeRates(
    state.limits,
    eyes[0].horizontal,
    eyes[1].horizontal,
    eyes[0].vertical,
  )
  return { eyes, rates }
}
