import type { MakerCurves } from '../assets/makerCurves'
import type { MakerIdle } from '../assets/makerIdle'
import type { MakerDynamicsState } from './makerBodyDynamics'
import type { MakerIkReach } from './makerBodyIk'
import type { MakerDynamicControls } from './makerDynamicProfiles'
import { advanceMakerIdle, type MakerIdleStep } from './makerIdle'
import { createMakerPose, type MakerNode } from './makerPose'
import type { MakerProportions } from './makerProportions'
import type { ShapeValues } from './shapeCurves'

export interface MakerPlaybackStep extends MakerIdleStep {
  /** A body reload or a write that leaves the selected values unchanged. */
  readonly bodyUpdated?: boolean
}

export interface MakerPlaybackInput {
  readonly values: ShapeValues
  readonly widthLast: boolean
  readonly controls: MakerDynamicControls
}

interface Frame {
  readonly normalized: number
  readonly neckTime: 'initial' | number
  readonly body: Float32Array
  readonly widthLast: boolean
}

/** Snapshot only the body controls. Face edits do not refresh particle
 * offsets. On entry the original controller sets up the body twice. */
export function nextMakerFrame(
  idle: Pick<MakerIdle, 'clip' | 'state'>,
  duration: number,
  { values, widthLast, controls }: MakerPlaybackInput,
  step: MakerPlaybackStep,
  previous?: Frame,
) {
  const { normalized, seconds } = advanceMakerIdle(idle, step, previous?.normalized)
  const body = new Float32Array(46)
  body.set(values.subarray(0, 44))
  body[44] = controls.softness
  body[45] = controls.weight
  const refreshBust =
    !previous ||
    previous.neckTime === 'initial' ||
    !!step.bodyUpdated ||
    previous.widthLast !== widthLast ||
    body.some((value, i) => value !== previous.body[i])
  const neckTime: Frame['neckTime'] = previous
    ? Math.min(
        duration,
        Math.fround((previous.neckTime === 'initial' ? 0 : previous.neckTime) + seconds),
      )
    : 'initial'
  return { normalized, seconds, neckTime, refreshBust, body, widthLast }
}

/** Bind one actor. An Animator rebind returns to the original binding
 * while the IK and particle histories continue. Reset starts a new entry. */
export function createMakerPlayback(
  nodes: readonly MakerNode[],
  curves: MakerCurves,
  proportions: MakerProportions & { readonly idle: MakerIdle },
) {
  const { idle } = proportions
  const pose = createMakerPose(nodes, curves, [], proportions)
  let history:
    | { frame: Frame; local: Float64Array; reach: MakerIkReach; dynamics: MakerDynamicsState }
    | undefined

  function advance(input: MakerPlaybackInput, step: MakerPlaybackStep) {
    const frame = nextMakerFrame(idle, idle.body.neck.duration, input, step, history?.frame)
    const { normalized, seconds, neckTime, refreshBust } = frame
    const { local, world, reach, dynamics } = pose(input.values, input.widthLast, {
      stage: 'frameEnd',
      normalized,
      seconds,
      neckTime,
      refreshBust,
      controls: input.controls,
      previousLocal: history && step.action !== 'rebind' ? history.local : 'prefab',
      ...(history && {
        previousReach: history.reach,
        previousDynamics: history.dynamics,
      }),
    })
    // Publish only after every controller and world matrix succeeded.
    // Consumers can modify their copy for downstream look controllers.
    history = { frame, local: local.slice(), reach: reach!, dynamics: dynamics! }
    return { normalized, seconds, local, world }
  }
  function reset() {
    history = undefined
  }
  return { pose, advance, reset }
}
