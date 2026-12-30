import { transformMatrix } from '../assets/transforms'
import type { MotionFrame } from './motion'
import type { studioMotion } from './studio'
import { studioLocalPose } from './studioConstraintEdits'
import { mountStudioMotion, studioAddress, type StudioMount } from './studioRig'
import type { StudioRouteGuide } from './studioRoute'
import type { StudioRouteStep } from './studioRouteMotion'
import { studioRouteStart } from './studioRoutePlayback'
import { studioRouteQuaternion, studioRouteScales } from './studioRouteScale'
import { studioRouteSpace, type StudioRouteBasis } from './studioRouteSpace'
import type { StudioSceneFrame, StudioSceneStep } from './studioScenePlayback'

type Mounted = ReturnType<typeof mountStudioMotion>
export type StudioRouteCommand = Pick<StudioRouteStep, 'command' | 'afterUpdate'>

/** Compile the incoming side of the rig without the tween or its descendants.
 * The final scene replay handles outgoing links. A driver depending on this
 * route's children would form a feedback loop and cannot be precomputed. */
export function* studioRouteInputs(
  root: StudioMount,
  start: StudioRouteGuide,
  bound: ReturnType<typeof studioMotion>,
  sources: readonly StudioMount[],
  pass: Mounted['constraintPass'],
  replay: (program: Mounted) => Iterable<StudioSceneFrame>,
  event?: (step: StudioSceneStep, index: number) => StudioRouteCommand | undefined,
): Generator<StudioRouteStep> {
  if (root.parent !== null)
    throw new Error('Supply a world basis for a nested constrained Studio route')
  const { point, aid } = start
  const mounts = [...sources, root, point, aid]
  const addresses = new Set(mounts.flatMap((m) => (m.address ? [studioAddress(m.address)] : [])))
  // Preserve the full endpoint table for priority and duplicate load IDs.
  const program = mountStudioMotion(bound, bound.sceneId, mounts, pass)
  for (const { index, reason } of program.constraintIssues) {
    const { child } = bound.endpoints[index]!
    if (child.status === 'bound' && addresses.has(studioAddress(child.target)))
      throw new Error('Invalid Studio route constraint input: ' + reason)
  }
  for (const { id, reason } of program.unbound) {
    const target = bound.targets.get(id)
    if (target && addresses.has(studioAddress(target)))
      throw new Error('Invalid Studio route driver: ' + reason)
  }
  const base = program.channels.get(root.id)!
  const first = program.channels.get(point.id)!
  const auxiliary = program.channels.get(aid.id)!
  const scales = studioRouteScales(root.rotation, studioRouteStart(start))
  function read(frame: MotionFrame) {
    if (frame.issues.length)
      throw new Error('Unresolved Studio route input: ' + frame.issues[0]!.reason)
    const basePose = studioLocalPose(base, frame)
    const startPose = studioLocalPose(first, frame)
    const aidPose = studioLocalPose(auxiliary, frame)
    return {
      basePose,
      startPose,
      aidPose,
      parent: { ...basePose, rotation: studioRouteQuaternion(basePose.rotation) },
      guide: { position: startPose.position, rotation: studioRouteQuaternion(startPose.rotation) },
    }
  }
  let index = 0
  for (const { step, update, frame } of replay(program)) {
    const early = read(update),
      late = read(frame)
    const prior = scales(late.guide.rotation, late.parent.rotation)
    const guides = new Map<string, Pick<StudioRouteBasis, 'position' | 'rotation'>>([
      [point.id, early.guide],
    ])
    let position = early.aidPose.position
    if (update.writer(auxiliary.position)?.owner === 'NodesConstraints') {
      // The guide solver projects to unit world scale. The tween runs before
      // the next scale correction, so retain the target in world space and
      // invert it through the two native transforms with the prior scales.
      const parent = transformMatrix({ id: root.id, ...early.basePose })
      const local = transformMatrix({ id: point.id, ...early.startPose }, parent)
      const world = transformMatrix({ id: aid.id, ...early.aidPose }, local)
      const at = studioRouteSpace({ ...early.parent, scale: prior.root }).local([
        world[12]!,
        world[13]!,
        world[14]!,
      ])
      position = studioRouteSpace({ ...early.guide, scale: prior.first }).local(at)
    }
    guides.set(aid.id, { position, rotation: early.aidPose.rotation })
    yield {
      time: step.time,
      seconds: step.seconds,
      ...event?.(step, index++),
      guides,
      parent: early.parent,
      scales: prior,
      lateGuides: new Map([
        [point.id, late.guide],
        [aid.id, late.aidPose],
      ]),
      lateParent: late.parent,
    }
  }
}
