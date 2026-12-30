import type { ByteSource } from '../io/source'
import { makerController, readControllerArchive } from './makerController'
import { createRigReader } from './rig'
import type { SerializedFile } from './serialized'
import { multiplyRotation, type Quaternion, type Vector } from './transforms'
import type { UnityDecoder } from './unity'

export interface EyeLimits {
  readonly minimum: number
  readonly maximum: number
  readonly up: number
  readonly down: number
}

export interface EyeReference {
  readonly original: Quaternion
  /** Neutral parent axes relative to the head root, before face sliders rotate them. */
  readonly parent: Quaternion
}

export interface EyeMotion {
  readonly limits: EyeLimits
  readonly lookType: number
  readonly threshold: number
  readonly multiplier: number
  readonly maxDifference: number
  readonly speed: number
  readonly frontDistance: number
  readonly nearDistance: number
  readonly horizontalLimit: number
  readonly verticalLimit: number
}

async function resolveGaze(stream: ByteSource, file: SerializedFile, signal?: AbortSignal) {
  const { fields, local, ownerId } = await makerController(
    stream,
    file,
    { field: 'eyeTypeStates', type: 'EyeTypeState', script: 'EyeLookCalc' },
    signal,
  )
  if (
    fields.count('eyeObjs') !== 2 ||
    fields.int('eyeObjs[0].eyeLR') !== 0 ||
    fields.int('eyeObjs[1].eyeLR') !== 1
  )
    throw new Error('Invalid Maker eye order')
  const ids = ['rootNode', 'trfCenter', 'eyeObjs[0].eyeTransform', 'eyeObjs[1].eyeTransform'].map(
    (key) => local(key, '$Transform', 4),
  )
  if (new Set(ids).size !== 4) throw new Error('Invalid Maker gaze rig')
  const nodes = await createRigReader(stream, file)
    .ancestors(ids, signal)
    .catch((cause: unknown) => {
      signal?.throwIfAborted()
      throw new Error('Invalid Maker gaze hierarchy', { cause })
    })
  function bone(i: number) {
    const { id, gameObjectId: object, name } = nodes.get(ids[i]!)!
    if (!name) throw new Error('Unnamed Maker gaze transform')
    return { id, object, name }
  }
  const root = bone(0),
    center = bone(1),
    left = bone(2),
    right = bone(3)
  if (root.object !== ownerId) throw new Error('Invalid Maker gaze owner')

  function reference(id: bigint): EyeReference {
    const node = nodes.get(id)!
    let parent: Quaternion = [0, 0, 0, 1]
    let seen = false
    for (let p = node.parent; p !== root.id;) {
      if (p === null) throw new Error('Detached Maker gaze transform')
      if (p === center.id) seen = true
      const next = nodes.get(p)!
      parent = multiplyRotation(next.rotation, parent)
      p = next.parent
    }
    if (!seen) throw new Error('Missing Maker gaze center in eye chain')
    return { original: node.rotation, parent }
  }
  function vector(key: string): Vector {
    return [fields.float(key + '.x'), fields.float(key + '.y'), fields.float(key + '.z')]
  }
  const forward = vector('headLookVector')
  const up = vector('headUpVector')
  const spacing = fields.float('centerEyeLength')
  const away = fields.float('sorasiRate')
  if (
    Math.abs(Math.hypot(...forward) - 1) > 1e-5 ||
    Math.abs(Math.hypot(...up) - 1) > 1e-5 ||
    Math.abs(forward[0] * up[0] + forward[1] * up[1] + forward[2] * up[2]) > 1e-5 ||
    spacing < 0 ||
    away < 0 ||
    away > 1
  )
    throw new Error('Invalid Maker gaze calibration')
  const count = fields.count('eyeTypeStates')
  if (count < 4 || count > 256) throw new Error('Unsupported Maker gaze state count')
  const states = Array.from({ length: count }, (_, i): EyeMotion => {
    const prefix = 'eyeTypeStates[' + i + '].'
    const read = (key: string) => fields.float(prefix + key)
    const limits = {
      minimum: read('minBendingAngle'),
      maximum: read('maxBendingAngle'),
      up: read('upBendingAngle'),
      down: read('downBendingAngle'),
    }
    if (limits.minimum >= limits.maximum || !(limits.up < 0 && limits.down > 0))
      throw new Error('Invalid Maker gaze limits')
    const state = {
      limits,
      lookType: fields.int(prefix + 'lookType'),
      threshold: read('thresholdAngleDifference'),
      multiplier: read('bendingMultiplier'),
      maxDifference: read('maxAngleDifference'),
      speed: read('leapSpeed'),
      // This spelling is part of the serialized type tree.
      frontDistance: read('forntTagDis'),
      nearDistance: read('nearDis'),
      horizontalLimit: read('hAngleLimit'),
      verticalLimit: read('vAngleLimit'),
    }
    if (
      state.threshold < 0 ||
      state.maxDifference < 0 ||
      state.speed < 0 ||
      state.frontDistance <= 0 ||
      state.nearDistance < 0 ||
      state.horizontalLimit < 0 ||
      state.horizontalLimit > 180 ||
      state.verticalLimit < 0 ||
      state.verticalLimit > 180
    )
      throw new Error('Invalid Maker gaze response')
    return state
  })
  return {
    root,
    center,
    left,
    right,
    states,
    forward,
    up,
    spacing,
    away,
    correct: fields.flag('correct', 'UInt8'),
    references: [reference(left.id), reference(right.id)] as const,
  }
}

/** Read the neutral eye frames and motion table independently of the face meshes. */
export function readMakerGaze(source: ByteSource, decode: UnityDecoder, signal?: AbortSignal) {
  return readControllerArchive(source, decode, resolveGaze, signal)
}

export type MakerGazeRig = Awaited<ReturnType<typeof readMakerGaze>>
