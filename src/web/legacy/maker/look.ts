import type { MakerTrackingMenus } from '../../../assets/makerTracking'
import { bindLookControls } from '../../../document/makerTracking'
import type { Asset, Workspace } from '../../../document/workspace'
import { bindMakerLook, type MakerLookRig } from '../../../scene/makerLook'
import type { MakerNode } from '../../../scene/makerPose'
import type { Point } from '../../../scene/camera'

export type MakerTracking = MakerLookRig & { readonly menus: MakerTrackingMenus }
type Step = ReturnType<typeof bindMakerLook>
type Frame = ReturnType<Step>

function equal(a: readonly number[], b: readonly number[]) {
  return a.every((v, i) => v === b[i])
}

function sameBones(a: Frame, b: Frame) {
  return (
    a.neck.rotations.every((q, i) => equal(q, b.neck.rotations[i]!)) &&
    a.eyes.every((eye, i) => equal(eye.rotation, b.eyes[i]!.rotation))
  )
}

function settled(a: Frame, b: Frame) {
  return (
    a.neck.elapsed === b.neck.elapsed &&
    a.material.left === a.rates.left &&
    a.material.right === a.rates.right &&
    a.material.vertical === a.rates.vertical &&
    a.neck.angles.every(
      ({ pitch, yaw }, i) => pitch === b.neck.angles[i]!.pitch && yaw === b.neck.angles[i]!.yaw,
    ) &&
    a.eyes.every(({ horizontal, vertical, up }, i) => {
      const other = b.eyes[i]!
      return horizontal === other.horizontal && vertical === other.vertical && equal(up, other.up)
    })
  )
}

/** Stop requesting frames once both controllers and the delayed material
 * channels agree. Never advance an idle controller by the entire idle time. */
export function bindPreviewLook(
  workspace: Workspace,
  asset: Asset,
  nodes: readonly MakerNode[],
  rig: MakerTracking,
) {
  const controls = bindLookControls(asset, rig.menus)
  let settings = controls.select(workspace)
  let owner = workspace.selected!.id
  let step = bindMakerLook(nodes, rig)
  let previous: Frame | undefined
  let previousPose: Parameters<Step>[0] | undefined
  let time: number | undefined
  let active = true
  return {
    fields: controls.fields,
    changed(now: number) {
      settings = controls.select(workspace)
      if (owner !== workspace.selected!.id) {
        owner = workspace.selected!.id
        step = bindMakerLook(nodes, rig)
        previous = undefined
        previousPose = undefined
        time = undefined
      } else if (!active) time = now
      active = true
    },
    suspend() {
      time = undefined
      active = true
    },
    advance(pose: Parameters<Step>[0], camera: Point, now: number) {
      if (!active && previous && previousPose === pose) return previous
      const seconds = time === undefined ? 0 : (now - time) / 1000
      time = now
      const current = step(pose, settings, camera, seconds)
      if (previous && previousPose === pose && sameBones(current, previous)) {
        current.world = previous.world
        active = seconds === 0 || !settled(current, previous)
      } else active = true
      previous = current
      previousPose = pose
      return current
    },
    get active() {
      return active
    },
  }
}
