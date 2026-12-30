import type { Vector } from '../assets/transforms'
import type { StudioMount } from './studioRig'
import type { StudioRouteGuide } from './studioRoute'
import { studioRouteEase } from './studioRouteEase'

const f = Math.fround

export interface StudioRouteSegment {
  readonly first: number
  readonly next: number
  readonly knots: readonly StudioMount[]
  readonly speed: number
  readonly easeType: number
}

/** A linked curve contributes both its point and its aid to the preceding
 * curve. The first point in the group owns the speed and easing. */
export function studioRouteSegments(points: readonly StudioRouteGuide[], loop: boolean) {
  const segments: StudioRouteSegment[] = []
  if (points.length < 2) return segments
  const limit = points.length - Number(!loop)
  for (let i = 0; i < limit;) {
    const first = i
    const head = points[i++]!
    const knots = [head.point]
    if (head.connection === 1) {
      knots.push(head.aid)
      while (i < limit && points[i]!.linked) {
        const linked = points[i++]!
        knots.push(linked.point, linked.aid)
      }
    } else if (head.connection !== 0)
      throw new RangeError('Unknown Studio route connection ' + head.connection)
    const next = i % points.length
    knots.push(points[next]!.point)
    segments.push({ first, next, knots, speed: head.speed, easeType: head.easeType })
  }
  return segments
}

function squared(a: Vector, b: Vector) {
  const x = f(a[0] - b[0]),
    y = f(a[1] - b[1]),
    z = f(a[2] - b[2])
  return f(x * x + y * y + z * z)
}

// Studio uses the engine's approximate Vector3 equality for joining paths.
function same(a: Vector, b: Vector) {
  return squared(a, b) < f(1e-10)
}

function extend([x, y, z]: Vector, b: Vector): Vector {
  return [f(x + f(x - b[0])), f(y + f(y - b[1])), f(z + f(z - b[2]))]
}

function padded(knots: readonly Vector[]) {
  const last = knots.length - 1
  const a = knots[0]!,
    b = knots[last]!
  const closed = same(a, b)
  return [
    closed ? knots[last - 1]! : extend(a, knots[1]!),
    ...knots,
    closed ? knots[1]! : extend(b, knots[last - 1]!),
  ]
}

// Round at the vector operations and scalar arguments of the native
// Catmull-Rom evaluator. Rounding just the result can change a segment's last tick.
function interpolate(path: readonly Vector[], u: number): Vector {
  const count = path.length - 3
  const at = u * count
  const i = Math.min(Math.floor(f(at)), count - 1)
  const t = f(at - i)
  const a = path[i]!,
    b = path[i + 1]!,
    c = path[i + 2]!,
    d = path[i + 3]!
  const t2 = f(t * t),
    t3 = f(t * t * t)
  function component(k: 0 | 1 | 2) {
    const p = a[k],
      q = b[k],
      r = c[k],
      s = d[k]
    const cubic = f(f(f(-p + f(3 * q)) - f(3 * r)) + s)
    const quadratic = f(f(f(2 * p - f(5 * q)) + 4 * r) - s)
    const linear = f(r - p)
    return f(f(f(f(cubic * t3) + f(quadratic * t2)) + f(linear * t)) + 2 * q) / 2
  }
  return [component(0), component(1), component(2)]
}

function pathLength(controls: readonly Vector[]) {
  // Studio passes its already padded spline to the length estimator, which
  // builds another pair of endpoints and measures the entire extended path.
  const path = padded(controls)
  const steps = controls.length * 20
  let previous = interpolate(path, 0)
  let length = 0
  for (let i = 1; i <= steps; i++) {
    const current = interpolate(path, f(i / steps))
    length = f(length + f(Math.sqrt(squared(previous, current))))
    previous = current
  }
  return length
}

/** Bind the segment to the world positions read at tween start. If the
 * previous tween ended short of the next knot, Studio leads in from there. */
export function studioRoutePath(
  knots: readonly Vector[],
  speed: number,
  easeType: number,
  from?: Vector,
) {
  if (knots.length < 2) throw new RangeError('A Studio route segment needs two points')
  const rate = f(speed)
  if (!Number.isFinite(rate) || rate <= 0) throw new RangeError('Invalid Studio route speed')
  studioRouteEase(easeType, 0)
  function point([x, y, z]: Vector): Vector {
    const v: Vector = [f(x), f(y), f(z)]
    if (!v.every(Number.isFinite)) throw new RangeError('Invalid Studio route position')
    return v
  }
  const points = knots.map(point)
  if (from) {
    const start = point(from)
    if (!same(start, points[0]!)) points.unshift(start)
  }
  const controls = padded(points)
  const length = pathLength(controls)
  const duration = f(length / rate)
  if (!Number.isFinite(duration)) throw new RangeError('Invalid Studio route duration')
  function position(progress: number) {
    const u = studioRouteEase(easeType, progress)
    return interpolate(controls, Math.min(1, Math.max(0, u)))
  }
  return { length, duration, position }
}
