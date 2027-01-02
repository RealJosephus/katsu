import type { MakerCurves } from '../assets/makerCurves'
import type { MakerIdle } from '../assets/makerIdle'
import { multiplyRotation, transformMatrix, type Quaternion } from '../assets/transforms'
import { assertOrigin } from '../io/source'
import { bindMakerBodyDynamics, type MakerDynamicsState } from './makerBodyDynamics'
import type { MakerDynamicControls } from './makerDynamicProfiles'
import { bindMakerBodyIk, type MakerIkReach } from './makerBodyIk'
import { bindMakerIkTargets } from './makerIkTargets'
import { bindMakerProportions, type MakerProportions } from './makerProportions'
import { bindMakerEntryNeck, bindMakerIdle, type MakerIdleTime } from './makerIdle'
import { makerEuler } from './makerRotation'
import { shapeInterval, shapeSampler, type ShapeFactors, type ShapeValues } from './shapeCurves'

export { makerEuler } from './makerRotation'

/** Parent-first local transforms in position, xyzw rotation, scale order. */
export interface MakerNode {
  readonly name: string
  readonly parent: number
  readonly local: Float32Array
}

/** One isolated body control sampled at -0.25, 0/24 through 24/24,
 * and 1.25, relative to the calibration character's neutral transform. */
export interface BodyResponse {
  readonly control: number
  readonly name: string
  readonly neutral: Float32Array
  readonly samples: Float32Array
}

function check(values: Float32Array, size: number) {
  if (values.length !== size || !values.every(Number.isFinite))
    throw new Error('Invalid Maker transform')
  for (let i = 0; i < size; i += 10) {
    if (
      Math.abs(Math.hypot(values[i + 3]!, values[i + 4]!, values[i + 5]!, values[i + 6]!) - 1) >
      0.0001
    )
      throw new Error('Invalid Maker rotation')
  }
}

function rotation(local: ShapeValues, start: number): Quaternion {
  return [local[start + 3]!, local[start + 4]!, local[start + 5]!, local[start + 6]!]
}

/** Rebuild a single joint in a parent-first pose, including inherited shear. */
export function makerMatrix(
  node: MakerNode,
  local: ShapeValues,
  index: number,
  world: readonly Float64Array[],
) {
  const k = index * 10
  return transformMatrix(
    {
      id: node.name,
      rotation: rotation(local, k),
      position: [local[k]!, local[k + 1]!, local[k + 2]!],
      scale: [local[k + 7]!, local[k + 8]!, local[k + 9]!],
    },
    node.parent === -1 ? undefined : world[node.parent],
  )
}
function dot(q: Quaternion, r: Quaternion) {
  return q[0] * r[0] + q[1] * r[1] + q[2] * r[2] + q[3] * r[3]
}

function blend(response: BodyResponse, amount: number, out: Float64Array, offset: number) {
  const { samples, neutral, name } = response
  const { key, fraction: t } =
    amount < 0
      ? { key: 0, fraction: 1 + 4 * amount }
      : amount > 1
        ? { key: 25, fraction: 4 * (amount - 1) }
        : shift(amount)
  const a = key * 10,
    b = a + 10
  const rest = rotation(neutral, 0)
  const left = rotation(samples, a),
    right = rotation(samples, b)
  const l = dot(left, rest) < 0 ? -1 : 1,
    h = dot(right, rest) < 0 ? -1 : 1
  let u = 1 - t,
    w = t
  if (amount < 0 || amount > 1) {
    const theta = Math.acos(Math.max(-1, Math.min(1, l * h * dot(left, right))))
    if (theta > 0.0001 && theta < Math.PI - 0.0001) {
      u = Math.sin(theta * (1 - t)) / Math.sin(theta)
      w = Math.sin(theta * t) / Math.sin(theta)
    }
  }
  const skirt = name.startsWith('cf_d_sk_')
  if (skirt) {
    const component = (i: number) => u * left[i]! * l + w * right[i]! * h
    const delta = multiplyRotation(
      [-rest[0], -rest[1], -rest[2], rest[3]],
      [component(0), component(1), component(2), component(3)],
    )
    out.set(multiplyRotation(rotation(out, offset), delta), offset + 3)
  }
  for (let j = 0; j < 10; j++) {
    const angle = j >= 3 && j < 7
    if (angle && skirt) continue
    const base = neutral[j]!
    const sample = angle
      ? u * samples[a + j]! * l + w * samples[b + j]! * h
      : (1 - t) * samples[a + j]! + t * samples[b + j]!
    const previous = out[offset + j]!
    out[offset + j] =
      j < 7 || name.startsWith('cf_s_siri_') || !base
        ? previous + sample - base
        : (previous * sample) / base
  }
}

function shift(amount: number) {
  const { key, fraction } = shapeInterval(amount)
  return { key: key + 1, fraction }
}

function calibratedCompounds(
  body: ShapeFactors,
  offsets: ReadonlyMap<string, number>,
  out: Float64Array,
) {
  const axis = (name: string, j: number) => {
    const values = body.get('cf_a_' + name)
    if (!values) throw new Error('Missing Maker source: ' + name)
    return values[j]!
  }
  for (const side of ['L', 'R']) {
    const at = (name: string) => offsets.get('cf_' + name + '_' + side)
    const arm = at('s_arm03')
    if (arm !== undefined)
      for (const j of [7, 8])
        out[arm + j + 1] =
          axis('arm03_blend01', j) * axis('arm03_blend02', j) * axis('height_aid', j)
    const bust = at('d_bust01'),
      base = at('s_bust00'),
      hip = at('s_siri')
    if (bust !== undefined)
      out.set(makerEuler(axis('bust01_size', 3), axis('bust_' + side + '_ry', 4), 0), bust + 3)
    if (base !== undefined) out.set(makerEuler(axis('bust_rx', 3), 0, 0), base + 3)
    if (hip !== undefined) out.set(makerEuler(axis('siri', 3), 0, 0), hip + 3)
    const mid = at('s_bnip025'),
      tip = at('s_bnipacc'),
      start = at('s_bnip015')
    for (const j of [6, 7, 8]) {
      if (mid !== undefined)
        out[mid + j + 1] = ((j === 8 ? 1 : 1.2) * axis('bnip02_size', j)) / axis('bnip01', j)
      if (tip !== undefined)
        out[tip + j + 1] = axis('bnipacc_size', j) / (axis('bnip02', j) * axis('bnip02_size', j))
      if (start !== undefined)
        out[start + j + 1] = 0.1 + axis('bnip015_size', 6) * axis('bnip015_size', j === 8 ? 8 : 7)
    }
  }
}

/** The unqualified time returns the Animator and shape pass for consumers
 * that apply their own world-space controllers before full-body IK. */
export type MakerPoseTime = MakerIdleTime &
  (
    | { readonly stage?: 'beforeIk' }
    | { readonly stage: 'afterIk'; readonly previousReach?: MakerIkReach }
    | {
        readonly stage: 'frameEnd'
        /** Elapsed seconds since the last frame, independent of the clip phase. */
        readonly seconds: number
        readonly controls: MakerDynamicControls
        readonly previousReach?: MakerIkReach
        /** Omit for a new character or a deliberate simulation reset. */
        readonly previousDynamics?: MakerDynamicsState
        /** Refresh offsets before IK on character entry and body updates. */
        readonly refreshBust?: boolean
        /** Omit for an already active animation or a separate look controller. */
        readonly neckTime?: 'initial' | number
      }
  )

/** Bind by unambiguous node name once. Neutral transforms and control
 * samples are independent of card, outfit, expression and write history. */
export function createMakerPose(
  nodes: readonly MakerNode[],
  curves: MakerCurves,
  calibration: readonly BodyResponse[],
  proportions?: MakerProportions & { readonly idle?: MakerIdle },
) {
  if (!nodes.length || nodes.length > 65536) throw new Error('Invalid Maker hierarchy')
  const basis = new Float64Array(nodes.length * 10)
  const offsets = new Map<string, number>(),
    ambiguous = new Set<string>()
  nodes.forEach(({ parent, name, local }, i) => {
    if (!Number.isInteger(parent) || parent < -1 || parent >= i)
      throw new Error('Unordered Maker hierarchy')
    check(local, 10)
    if (offsets.has(name)) ambiguous.add(name)
    offsets.set(name, i * 10)
    basis.set(local, i * 10)
  })
  const unique = (name: string) => {
    if (ambiguous.has(name)) throw new Error('Ambiguous Maker transform: ' + name)
    return offsets.get(name)
  }
  const source = proportions && bindMakerProportions(nodes, curves.body, proportions)
  const idle = proportions?.idle
  if (idle) {
    assertOrigin(idle.ik.range, idle.state.range)
    assertOrigin(idle.body.ik.range, idle.body.range)
  }
  const animate = idle && bindMakerIdle(nodes, idle)
  const neck = idle && bindMakerEntryNeck(nodes, idle.body.neck)
  const track = idle && bindMakerIkTargets(nodes, idle.body.ik, idle.ik)
  const solve = idle && bindMakerBodyIk(nodes, idle.body.ik, idle.ik)
  const simulate = idle && bindMakerBodyDynamics(nodes, idle.body, proportions!.sex)
  const seen = new Set<string>()
  const drives = calibration
    .map((response) => {
      const { name, control, neutral, samples } = response
      const id = control + '\0' + name
      if (!Number.isInteger(control) || control < 0 || control >= 44 || seen.has(id))
        throw new Error('Invalid Maker body response')
      seen.add(id)
      check(neutral, 10)
      check(samples, 270)
      const offset = unique(name)
      if (offset !== undefined && source?.targets.has(offset))
        throw new Error('Duplicate Maker proportion driver: ' + name)
      const shared = control === 23 && /^cf_d_sk_0[1357]_00$/.test(name)
      return { response, offset, shared }
    })
    .sort((a, b) => a.response.control - b.response.control)
  const masks = new Map<string, Set<number>>()
  for (const { name, axes } of curves.head.bindings) {
    const mask = masks.get(name) ?? new Set<number>()
    for (const axis of axes) mask.add(axis)
    masks.set(name, mask)
  }
  const face = Array.from(masks, ([name, axes]) => ({ name, axes, offset: unique(name) }))
  const sampleBody = shapeSampler(curves.body, source ? 'single' : 'continuous'),
    sampleHead = shapeSampler(curves.head)
  return (values: ShapeValues, widthLast = false, time?: MakerPoseTime) => {
    if (!!animate !== !!time) throw new Error('Inconsistent Maker animation time')
    const body = sampleBody(values, widthLast)
    const head = sampleHead(values)
    const local = basis.slice()
    if (animate && time) animate(local, time)
    for (const { response, offset, shared } of drives) {
      if (offset === undefined) continue
      const amount = values[shared && widthLast ? 22 : response.control]!
      if (amount !== 0.5) blend(response, amount, local, offset)
    }
    for (const { name, axes, offset } of face) {
      if (offset === undefined) continue
      const factor = head.get(name)!
      let rotate = false
      for (const j of axes) {
        if (j >= 3 && j < 6) rotate = true
        else local[offset + (j < 3 ? j : j + 1)] = factor[j]!
      }
      if (rotate) local.set(makerEuler(factor[3]!, factor[4]!, factor[5]!), offset + 3)
    }
    if (source) source.apply(body, local, values)
    else calibratedCompounds(body, offsets, local)
    let dynamics: MakerDynamicsState | undefined
    if (time?.stage === 'frameEnd') {
      if (Math.fround(time.controls.size) !== Math.fround(values[4]!))
        throw new Error('Mismatched Maker dynamics size')
      dynamics = time.refreshBust
        ? simulate!.refreshBust(local, time.controls, time.previousDynamics)
        : time.previousDynamics
    }
    track?.(local, values)
    const reach =
      time?.stage === 'afterIk' || time?.stage === 'frameEnd'
        ? solve!(local, time.previousReach)
        : undefined
    if (time?.stage === 'frameEnd') {
      dynamics = simulate!(local, time.controls, time.seconds, dynamics)
      if (time.neckTime !== undefined) neck!(local, time.neckTime, time.seconds)
    }
    const world: Float64Array[] = []
    for (const [i, node] of nodes.entries()) {
      const k = 10 * i
      const q = rotation(local, k)
      const length = Math.hypot(...q)
      if (!length || !Number.isFinite(length))
        throw new Error('Degenerate rotation at ' + node.name)
      const unit: Quaternion = [q[0] / length, q[1] / length, q[2] / length, q[3] / length]
      local.set(unit, k + 3)
      world.push(makerMatrix(node, local, i, world))
    }
    return { local, world, reach, dynamics }
  }
}
