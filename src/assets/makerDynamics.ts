import { makerReference } from './makerComponents'
import type { ObjectFields } from './objectFields'
import type { Vector } from './transforms'

function readChain(record: ObjectFields, paths: ReadonlyMap<bigint, string>) {
  const { float, text, count, int } = record
  function flag(field: string) {
    return record.flag(field, 'UInt8')
  }
  function vector(field: string): Vector {
    return [float(field + '.x'), float(field + '.y'), float(field + '.z')]
  }
  function target(field: string) {
    const path = paths.get(makerReference(record, field, '$Transform'))
    if (!path) throw new Error('Unbound Maker dynamics transform: ' + field)
    return path
  }
  function response(prefix: string) {
    return {
      damping: float(prefix + 'Damping'),
      elasticity: float(prefix + 'Elasticity'),
      stiffness: float(prefix + 'Stiffness'),
      inert: float(prefix + 'Inert'),
    }
  }

  const root = target('Root')
  const rate = float('UpdateRate')
  const speed = float('ReflectSpeed')
  const maxSteps = int('HeavyLoopMaxCount')
  const selected = int('PtnNo')
  if (
    rate <= 0 ||
    speed <= 0 ||
    maxSteps < 1 ||
    count('Colliders') !== 0 ||
    count('Patterns') !== 3 ||
    selected < 0 ||
    selected >= 3
  )
    throw new Error('Unsupported Maker dynamics layout')

  const first = target('Bones[0]')
  const match = /(?:^|\/)cf_(j_bust01|d_siri01)_([LR])$/.exec(first)
  if (!match) throw new Error('Unknown Maker particle chain: ' + first)
  const side = match[2]!
  const bust = match[1] === 'j_bust01'
  const names = bust ? ['j_bust01', 'j_bust02', 'j_bust03'] : ['d_siri01', 'j_siri']
  if (count('Bones') !== names.length) throw new Error('Invalid Maker particle count')
  const bones = names.map((name, i) => {
    const path = target('Bones[' + i + ']')
    if (path.split('/').at(-1) !== 'cf_' + name + '_' + side)
      throw new Error('Invalid Maker particle target: ' + path)
    return path
  })
  if (bones.some((path, i) => i && !path.startsWith(bones[i - 1]! + '/')))
    throw new Error('Disconnected Maker particle chain')
  const patterns = Array.from({ length: 3 }, (_, i) => {
    const prefix = 'Patterns[' + i + '].'
    if (count(prefix + 'Params') !== bones.length)
      throw new Error('Incomplete Maker particle parameters')
    const parameters = bones.map((path, j) => {
      const row = prefix + 'Params[' + j + '].'
      const reference = target(row + 'RefTransform')
      if (text(row + 'Name') !== path.split('/').at(-1) || reference !== (j ? path + '_01' : path))
        throw new Error('Mismatched Maker particle reference: ' + path)
      return {
        reference,
        rotate: flag(row + 'IsRotationCalc'),
        ...response(row),
        length: float(row + 'NextBoneLength'),
        radius: float(row + 'CollisionRadius'),
        limit: flag(row + 'IsMoveLimit'),
        minimum: vector(row + 'MoveLimitMin'),
        maximum: vector(row + 'MoveLimitMax'),
        minLength: float(row + 'KeepLengthLimitMin'),
        maxLength: float(row + 'KeepLengthLimitMax'),
        crush: flag(row + 'IsCrush'),
        minArea: float(row + 'CrushMoveAreaMin'),
        maxArea: float(row + 'CrushMoveAreaMax'),
        minExpansion: float(row + 'CrushAddXYMin'),
        maxExpansion: float(row + 'CrushAddXYMax'),
      }
    })
    return {
      name: text(prefix + 'Name'),
      gravity: vector(prefix + 'Gravity'),
      end: { offset: vector(prefix + 'EndOffset'), ...response(prefix + 'EndOffset') },
      parameters,
    }
  })
  return {
    range: record.links.range,
    id: record.links.pathId,
    enabled: flag('m_Enabled'),
    bust,
    side,
    root,
    rate,
    speed,
    maxSteps,
    gravity: vector('Gravity'),
    force: vector('Force'),
    bones,
    selected,
    patterns,
  }
}

/** Root is the frame for object motion. The driven particles follow
 * Bones in serialized order, even when two components share a Root. */
export function readMakerDynamics(
  records: readonly ObjectFields[],
  paths: ReadonlyMap<bigint, string>,
) {
  if (records.length !== 4) throw new Error('Missing or ambiguous Maker dynamics components')
  const chains = records.map((record) => readChain(record, paths))
  if (new Set(chains.map((c) => Number(c.bust) + c.side)).size !== 4)
    throw new Error('Duplicate Maker particle chain')
  for (const { root, bust, bones, side } of chains) {
    const valid = bust
      ? root.split('/').at(-1) === 'cf_d_bust01_' + side &&
        bones[0] === root + '/cf_j_bust01_' + side
      : chains.some((c) => !c.bust && c.bones[0] === root)
    if (!valid) throw new Error('Mismatched Maker dynamics root')
  }
  return chains
}

export type MakerDynamics = ReturnType<typeof readMakerDynamics>
