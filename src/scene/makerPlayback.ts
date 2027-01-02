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

type Binding = MakerProportions & { readonly idle: MakerIdle }

interface History {
  readonly frame: Frame
  readonly local: Float64Array
  readonly reach: MakerIkReach
  readonly dynamics: MakerDynamicsState
}

class MakerPlayback {
  readonly pose: ReturnType<typeof createMakerPose>
  readonly #binding: Binding
  readonly #length: number
  #history: History | undefined

  constructor(nodes: readonly MakerNode[], curves: MakerCurves, binding: Binding) {
    this.pose = createMakerPose(nodes, curves, [], binding)
    this.#binding = binding
    this.#length = nodes.length * 10
  }

  /** A head replacement keeps the registered skeleton and its body
   * controllers. The appended face renderers may have a different count. */
  continueFrom(previous: MakerPlayback) {
    const { body, idle, sex } = this.#binding
    if (
      this.#history ||
      previous.#binding.body !== body ||
      previous.#binding.idle !== idle ||
      previous.#binding.sex !== sex
    )
      throw new Error('Incompatible Maker playback history')
    const source = previous.#history
    if (!source) return
    const local = new Float64Array(this.#length)
    local.set(source.local.subarray(0, body.nodeCount * 10))
    this.#history = { ...source, local }
  }

  advance(input: MakerPlaybackInput, step: MakerPlaybackStep) {
    const history = this.#history
    const { idle } = this.#binding
    const frame = nextMakerFrame(idle, idle.body.neck.duration, input, step, history?.frame)
    const { normalized, seconds, neckTime, refreshBust } = frame
    const { local, world, reach, dynamics } = this.pose(input.values, input.widthLast, {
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
    this.#history = { frame, local: local.slice(), reach: reach!, dynamics: dynamics! }
    return { normalized, seconds, local, world }
  }
  reset() {
    this.#history = undefined
  }
}

/** Bind one actor. An Animator rebind returns to the original binding
 * while the IK and particle histories continue. Reset starts a new entry. */
export function createMakerPlayback(
  nodes: readonly MakerNode[],
  curves: MakerCurves,
  binding: Binding,
) {
  return new MakerPlayback(nodes, curves, binding)
}
