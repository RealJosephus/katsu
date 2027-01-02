import type { ByteSource } from '../io/source'
import type { CurvePoint } from '../timeline/curve'
import { controllerCandidates, readController, readControllerArchive } from './makerController'
import { createRigReader, type RigNode } from './rig'
import type { SerializedFile } from './serialized'
import type { UnityDecoder } from './unity'

const signature = { field: 'neckTypeStates', type: 'NeckTypeStateVer2', script: 'NeckLookCalcVer2' }

export async function resolveMakerNeck(
  stream: ByteSource,
  file: SerializedFile,
  signal?: AbortSignal,
) {
  const candidates = controllerCandidates(file, signature)
  if (!candidates.length || candidates.length > 16)
    throw new Error('Invalid Maker neck controller count')
  const reader = createRigReader(stream, file)
  const matches = []
  for (const id of candidates) {
    const { fields, local, ownerId } = await readController(stream, file, signature, id, signal)
    if (fields.count('aBones') !== 2) throw new Error('Unsupported Maker neck chain')
    const transform = (key: string) => local(key, '$Transform', 4)
    const neck = transform('aBones[0].neckBone')
    const head = transform('aBones[1].neckBone')
    const base = transform('boneCalcAngle')
    const ref = transform('aBones[1].referenceCalc')
    const aim = transform('transformAim')
    const ids = [neck, head, base, ref, aim]
    const nodes = await reader.ancestors(ids, signal)
    const root = nodes.values().next().value
    if (!root || root.name !== 'p_cf_body_bone') continue
    // A second controller on the low-detail body can point at identically
    // named bones. All links must stay on the selected high-detail chain.
    const grandparent = (id: bigint) => {
      const parent = nodes.get(id)!.parent
      return parent === null ? undefined : nodes.get(parent)!.parent
    }
    if (
      new Set(ids).size !== ids.length ||
      [...nodes.values()].filter((n) => n.parent === null).length !== 1 ||
      nodes.get(neck)!.gameObjectId !== ownerId ||
      nodes.get(head)!.parent !== neck ||
      nodes.get(ref)!.parent !== neck ||
      grandparent(aim) !== head ||
      grandparent(base) !== nodes.get(neck)!.parent ||
      transform('aBones[0].referenceCalc') !== base
    )
      throw new Error('Invalid Maker neck reference chain')
    function point(id: bigint) {
      const path: string[] = []
      for (let current: bigint | null = id; current !== null;) {
        const node: RigNode = nodes.get(current)!
        if (!node.name || path.length >= 256) throw new Error('Invalid Maker neck transform path')
        path.push(node.name)
        current = node.parent
      }
      return { id, path: path.reverse() }
    }
    matches.push({
      fields,
      neck: point(neck),
      head: point(head),
      base: point(base),
      reference: point(ref),
      aim: point(aim),
    })
  }
  if (matches.length !== 1) throw new Error('Expected one high-detail Maker neck controller')
  const { fields, ...points } = matches[0]!
  const duration = fields.float('changeTypeLeapTime')
  const blend = fields.float('calcLerp')
  if (
    !fields.flag('isEnabled', 'UInt8') ||
    fields.flag('skipCalc', 'UInt8') ||
    duration <= 0 ||
    blend < 0 ||
    blend > 1
  )
    throw new Error('Unsupported Maker neck controller settings')
  const curvePath = 'changeTypeLerpCurve.m_Curve'
  const count = fields.count(curvePath)
  if (count < 2 || count > 256) throw new Error('Invalid Maker neck transition curve')
  const curve: CurvePoint[] = []
  for (let i = 0; i < count; i++) {
    const read = (key: string) => fields.float(curvePath + '[' + i + '].' + key)
    const time = read('time')
    if (i && time <= curve[i - 1]!.time) throw new Error('Unordered Maker neck transition')
    curve.push({
      time,
      value: read('value'),
      inTangent: read('inSlope'),
      outTangent: read('outSlope'),
    })
  }
  if (curve[0]!.time !== 0 || curve.at(-1)!.time !== 1)
    throw new Error('Incomplete Maker neck transition')
  const length = fields.count('neckTypeStates')
  if (length < 4 || length > 256) throw new Error('Invalid Maker neck state count')
  const states = Array.from({ length }, (_, i) => {
    const prefix = 'neckTypeStates[' + i + '].'
    const read = (key: string) => fields.float(prefix + key)
    function limits(j: number) {
      const key = 'aParam[' + j + '].'
      const minimum = read(key + 'minBendingAngle'),
        maximum = read(key + 'maxBendingAngle')
      const up = read(key + 'upBendingAngle'),
        down = read(key + 'downBendingAngle')
      if (minimum > maximum || up > down) throw new Error('Invalid Maker neck limits')
      return { minimum, maximum, up, down }
    }
    if (
      fields.count(prefix + 'aParam') !== 2 ||
      fields.flag(prefix + 'isLimitBreakBackup', 'UInt8')
    )
      throw new Error('Invalid Maker neck parameters')
    const state = {
      lookType: fields.int(prefix + 'lookType'),
      neck: limits(0),
      head: limits(1),
      speed: read('leapSpeed'),
      horizontalLimit: read('hAngleLimit'),
      verticalLimit: read('vAngleLimit'),
      margin: read('limitBreakCorrectionValue'),
      away: read('limitAway'),
    }
    if (
      state.speed < 0 ||
      state.horizontalLimit < 0 ||
      state.horizontalLimit > 180 ||
      state.verticalLimit < 0 ||
      state.verticalLimit > 180 ||
      state.margin < 0 ||
      state.away < 0
    )
      throw new Error('Invalid Maker neck response')
    return state
  })
  return { ...points, duration, blend, curve, states }
}

export function readMakerNeck(source: ByteSource, decode: UnityDecoder, signal?: AbortSignal) {
  return readControllerArchive(source, decode, resolveMakerNeck, signal)
}

export type MakerNeckRig = Awaited<ReturnType<typeof readMakerNeck>>
