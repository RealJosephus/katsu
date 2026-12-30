import type { MakerGazeRig } from '../assets/makerGaze'
import type { MakerNeckRig } from '../assets/makerNeck'
import { multiplyRotation, type Quaternion, type Vector } from '../assets/transforms'
import { aimEyes, eyeTargets, neutralEyes, type EyeFrame, type EyePose } from './eyeLook'
import { vector, unitRotation } from './lookMath'
import { makerGazeRates } from './makerGaze'
import { makerMatrix, type MakerNode } from './makerPose'
import { bindMakerTarget } from './makerTracking'
import { createNeckLook } from './neckLook'

export interface MakerLookRig {
  readonly gaze: MakerGazeRig
  readonly neck: MakerNeckRig
}

export interface MakerLookSettings {
  readonly eyes: number
  readonly eyesRate: number
  readonly neck: number
  readonly neckRate: number
}

interface Pose {
  readonly local: Float64Array
  readonly world: readonly Float64Array[]
}

function bindJoints(nodes: readonly MakerNode[], { gaze, neck }: MakerLookRig) {
  const parent = (i: number) => nodes[i]!.parent
  for (const [i, node] of nodes.entries())
    if (!Number.isInteger(node.parent) || node.parent < -1 || node.parent >= i)
      throw new Error('Unordered Maker look hierarchy')
  function chain(index: number, ancestor = -1) {
    const path: number[] = []
    for (let i = index; i !== ancestor; i = parent(i)) {
      if (i < 0 || path.length >= 256) throw new Error('Disconnected Maker look hierarchy')
      path.push(i)
    }
    return path.reverse()
  }
  function find(path: readonly string[]) {
    const matches: number[] = []
    for (const [i, node] of nodes.entries()) {
      if (node.name !== path.at(-1)) continue
      let j = i
      for (let k = path.length - 1; k >= 0; k--) {
        if (j < 0 || nodes[j]!.name !== path[k]) break
        if (k === 0) matches.push(i)
        j = parent(j)
      }
    }
    if (matches.length !== 1) throw new Error('Unmatched Maker look joint: ' + path.join('/'))
    return matches[0]!
  }
  const neckId = find(neck.neck.path),
    head = find(neck.head.path),
    aim = find(neck.aim.path)
  const base = find(neck.base.path),
    reference = find(neck.reference.path)
  const root = find([gaze.root.name]),
    center = find([gaze.center.name])
  const left = find([gaze.left.name]),
    right = find([gaze.right.name])
  if (
    parent(neckId) < 0 ||
    parent(head) !== neckId ||
    parent(reference) !== neckId ||
    parent(root) !== parent(aim) ||
    nodes[parent(aim)]?.name !== 'cf_s_head' ||
    nodes[parent(base)]?.name !== 'cf_s_spine03' ||
    parent(parent(aim)) !== head ||
    parent(parent(base)) !== parent(neckId) ||
    new Set([neckId, head, aim, reference, base, root, center, left, right]).size !== 9
  )
    throw new Error('Mismatched Maker look rig')
  chain(center, root)
  chain(left, center)
  chain(right, center)
  const toAim = chain(aim, parent(neckId))
  const paths = new Map(
    [parent(neckId), head, aim, base, root, center, parent(left), parent(right)].map((i) => [
      i,
      chain(i),
    ]),
  )
  // Rebuild skinning matrices in two passes. The eye parents must see the
  // final neck turn, while the iris descendants must see the eye turn too.
  const branch = new Uint8Array(nodes.length)
  const body: number[] = [],
    eyes: number[] = []
  for (let i = 0; i < nodes.length; i++) {
    const inherited = branch[parent(i)] ?? 0
    if (i === left || i === right) {
      if (inherited !== 1) throw new Error('Invalid Maker eye branches')
      branch[i] = 2
    } else branch[i] = i === neckId ? 1 : inherited
    if (branch[i] === 1) body.push(i)
    else if (branch[i] === 2) eyes.push(i)
  }
  return { neckId, head, aim, base, reference, root, center, left, right, toAim, paths, body, eyes }
}

/** One controller history per actor. The input pose contains the current
 * animation and shape edits only, and may be reused across display frames. */
export function bindMakerLook(
  nodes: readonly MakerNode[],
  rig: MakerLookRig,
  initial?: readonly [EyePose, EyePose],
) {
  const { gaze, neck } = rig
  const joint = bindJoints(nodes, rig)
  const neckTarget = bindMakerTarget(nodes, 'neck')
  const eyeTarget = bindMakerTarget(nodes, 'eyes')
  const turn = createNeckLook(neck)
  if (
    gaze.states[1]?.lookType !== 1 ||
    gaze.states[3]?.lookType !== 2 ||
    neck.states[1]?.lookType !== 1 ||
    neck.states[2]?.lookType !== 2 ||
    neck.states[3]?.lookType !== 0
  )
    throw new Error('Incompatible Maker look patterns')
  let previous = initial ?? neutralEyes(gaze)
  let rates = makerGazeRates(
    gaze.states[1].limits,
    previous[0].horizontal,
    previous[1].horizontal,
    previous[0].vertical,
  )
  return (pose: Pose, settings: MakerLookSettings, camera: Vector, seconds: number) => {
    if (pose.local.length !== nodes.length * 10 || pose.world.length !== nodes.length)
      throw new Error('Invalid Maker look pose')
    const { neckId, head, aim, base, reference, root, center, left, right } = joint
    const local = pose.local.slice(),
      world = pose.world.slice()
    const parent = (id: number) => nodes[id]!.parent
    function rotation(id: number): Quaternion {
      const k = id * 10 + 3
      return [local[k]!, local[k + 1]!, local[k + 2]!, local[k + 3]!]
    }
    // A scaled world matrix cannot be used to recover the chain's rotation.
    function orientation(id: number) {
      let q: Quaternion = [0, 0, 0, 1]
      for (const i of joint.paths.get(id)!) q = multiplyRotation(q, rotation(i))
      return unitRotation(q)
    }
    function position(id: number) {
      const m = world[id]!
      return vector(m[12]!, m[13]!, m[14]!)
    }
    function frame(id: number) {
      return { position: position(id), rotation: orientation(id) }
    }
    function rebuild(indices: readonly number[]) {
      for (const i of indices) world[i] = makerMatrix(nodes[i]!, local, i, world)
    }
    function apply(a: Quaternion, b: Quaternion, indices: readonly number[]) {
      local.set(a, neckId * 10 + 3)
      local.set(b, head * 10 + 3)
      rebuild(indices)
    }
    const target = neckTarget(settings.neck, settings.neckRate, camera, world)
    const result = turn(
      target.pattern,
      target.position,
      seconds,
      [rotation(neckId), rotation(head)],
      ([a, b]) => {
        apply(a, b, joint.toAim)
        return {
          base: frame(base),
          aim: frame(aim),
          head: orientation(head),
          parent: orientation(parent(neckId)),
          headReference: rotation(reference),
        }
      },
    )
    apply(...result.rotations, joint.body)
    const point = eyeTarget(settings.eyes, settings.eyesRate, camera, world)
    // Both origins inherit the new head turn, including eye spacing and
    // any translation on the eye joints themselves.
    rebuild([left, right])
    const eye = (id: number) => ({ position: position(id), parent: orientation(parent(id)) })
    const geometry: EyeFrame = {
      root: frame(root),
      center: { world: world[center]!, rotation: orientation(center) },
      eyes: [eye(left), eye(right)],
    }
    const mode = gaze.states[point.pattern]!
    const goal = eyeTargets(gaze, mode, geometry, point.position)
    const current = aimEyes(gaze, mode, geometry, goal, previous, seconds)
    local.set(current.eyes[0].rotation, left * 10 + 3)
    local.set(current.eyes[1].rotation, right * 10 + 3)
    rebuild(joint.eyes)
    // Face and pupil materials run before the controllers, so publish the
    // preceding frame's rates alongside the newly evaluated bone matrices.
    const material = rates
    rates = current.rates
    previous = current.eyes
    return {
      world,
      local,
      material,
      neck: result,
      neckTarget: target,
      eyeTarget: point,
      goal,
      ...current,
    }
  }
}
