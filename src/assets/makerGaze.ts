import type { ByteSource } from '../io/source'
import { makerController, readControllerArchive } from './makerController'
import type { SerializedFile } from './serialized'
import type { UnityDecoder } from './unity'

export interface EyeLimits {
  readonly minimum: number
  readonly maximum: number
  readonly up: number
  readonly down: number
}

async function resolveGaze(stream: ByteSource, file: SerializedFile, signal?: AbortSignal) {
  const { fields, local, rig, ownerId } = await makerController(
    stream,
    file,
    { field: 'eyeTypeStates', type: 'EyeTypeState', script: 'EyeLookCalc' },
    signal,
  )
  async function bone(key: string) {
    const id = local(key, '$Transform', 4)
    const transform = await rig(id, 'Transform', signal)
    const object = transform.pointer('m_GameObject', 'GameObject')
    if (!object) throw new Error('Missing Maker gaze transform owner')
    const gameObject = await rig(object, 'GameObject', signal)
    const name = gameObject.name()
    if (!name || !gameObject.pointers('m_Component', 'Component').includes(id))
      throw new Error('Invalid Maker gaze transform at ' + key)
    return { id, object, name }
  }
  if (
    fields.count('eyeObjs') !== 2 ||
    fields.int('eyeObjs[0].eyeLR') !== 0 ||
    fields.int('eyeObjs[1].eyeLR') !== 1
  )
    throw new Error('Invalid Maker eye order')
  const root = await bone('rootNode')
  const center = await bone('trfCenter')
  const left = await bone('eyeObjs[0].eyeTransform')
  const right = await bone('eyeObjs[1].eyeTransform')
  if (root.object !== ownerId || new Set([root.id, center.id, left.id, right.id]).size !== 4)
    throw new Error('Invalid Maker gaze rig')
  const count = fields.count('eyeTypeStates')
  if (count < 4 || count > 256) throw new Error('Unsupported Maker gaze state count')
  const states = Array.from({ length: count }, (_, i) => {
    const prefix = 'eyeTypeStates[' + i + '].'
    const limits: EyeLimits = {
      minimum: fields.float(prefix + 'minBendingAngle'),
      maximum: fields.float(prefix + 'maxBendingAngle'),
      up: fields.float(prefix + 'upBendingAngle'),
      down: fields.float(prefix + 'downBendingAngle'),
    }
    if (
      limits.minimum >= limits.maximum ||
      Math.min(limits.up, limits.down) >= 0 ||
      Math.max(limits.up, limits.down) <= 0
    )
      throw new Error('Invalid Maker gaze limits')
    return { limits, lookType: fields.int(prefix + 'lookType') }
  })
  return { root, center, left, right, states }
}

/** Read the lookup table from the base rig, independently of the face meshes. */
export function readMakerGaze(source: ByteSource, decode: UnityDecoder, signal?: AbortSignal) {
  return readControllerArchive(source, decode, resolveGaze, signal)
}
