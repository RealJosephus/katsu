import type { ByteSource } from '../io/source'
import { readObjectFields, type ObjectFields } from './objectFields'
import type { PrefabHierarchy, PrefabNode } from './rig'
import type { SerializedFile } from './serialized'

function line(data: ObjectFields, node: PrefabNode, file: SerializedFile) {
  const { pointers, pathId: rendererId } = data.links
  const refs = new Map(pointers.map((p) => [p.field, p]))
  if (refs.size !== pointers.length)
    throw new Error('Duplicate LineRenderer pointer at ' + rendererId)
  const owner = refs.get('m_GameObject')
  if (
    owner?.type !== 'PPtr<GameObject>' ||
    owner.kind !== 'local' ||
    owner.pathId !== node.gameObjectId
  )
    throw new Error('Mismatched LineRenderer owner at ' + rendererId)
  const materials = Array.from({ length: data.count('m_Materials', 'PPtr<Material>') }, (_, i) => {
    const ref = refs.get('m_Materials[' + i + ']')
    if (ref?.type === 'PPtr<Material>' && ref.fileId === 0) {
      if (ref.kind === 'null') return null
      if (ref.kind === 'local' && file.objects.get(ref.pathId)?.classId === 21) return ref.pathId
    }
    throw new Error('Invalid LineRenderer material at ' + rendererId)
  })
  const positions = Array.from({ length: data.count('m_Positions', 'Vector3f') }, (_, i) => {
    const p = 'm_Positions[' + i + '].'
    return [data.float(p + 'x'), data.float(p + 'y'), data.float(p + 'z')] as const
  })
  const parameters = 'm_Parameters.'
  const curve = parameters + 'widthCurve.'
  const keys = Array.from({ length: data.count(curve + 'm_Curve', 'Keyframe') }, (_, i) => {
    const p = curve + 'm_Curve[' + i + '].'
    return {
      time: data.float(p + 'time'),
      value: data.float(p + 'value'),
      inSlope: data.float(p + 'inSlope'),
      outSlope: data.float(p + 'outSlope'),
    }
  })
  const gradient = parameters + 'colorGradient.'
  const colors = data.byte(gradient + 'm_NumColorKeys')
  const alphas = data.byte(gradient + 'm_NumAlphaKeys')
  if (colors > 8 || alphas > 8) throw new Error('Invalid LineRenderer gradient at ' + rendererId)
  // Color and alpha share storage but have independent counts and times.
  const stops = Array.from({ length: 8 }, (_, i) => {
    const p = gradient + 'key' + i + '.'
    return {
      rgba: [
        data.float(p + 'r'),
        data.float(p + 'g'),
        data.float(p + 'b'),
        data.float(p + 'a'),
      ] as const,
      colorTime: data.ushort(gradient + 'ctime' + i),
      alphaTime: data.ushort(gradient + 'atime' + i),
    }
  })
  return {
    kind: 'line',
    enabled: data.flag('m_Enabled'),
    rig: { rendererId, gameObjectId: node.gameObjectId, transformId: node.id, materials },
    positions,
    worldSpace: data.flag('m_UseWorldSpace'),
    loop: data.flag('m_Loop'),
    widthMultiplier: data.float(parameters + 'widthMultiplier'),
    widthCurve: {
      keys,
      preInfinity: data.int(curve + 'm_PreInfinity'),
      postInfinity: data.int(curve + 'm_PostInfinity'),
      rotationOrder: data.int(curve + 'm_RotationOrder'),
    },
    gradient: { mode: data.int(gradient + 'm_Mode'), colors, alphas, stops },
    cornerVertices: data.int(parameters + 'numCornerVertices'),
    capVertices: data.int(parameters + 'numCapVertices'),
    alignment: data.int(parameters + 'alignment'),
    textureMode: data.int(parameters + 'textureMode'),
  } as const
}

export type PrefabLine = ReturnType<typeof line>

/** Lines have their own points and materials. A MeshFilter on the same
 * GameObject belongs to a different renderer. */
export async function readPrefabLines(
  source: ByteSource,
  file: SerializedFile,
  hierarchy: PrefabHierarchy,
  signal?: AbortSignal,
) {
  const lines: PrefabLine[] = []
  let remaining = 8 * 1024 * 1024
  for (const node of hierarchy.nodes.values()) {
    for (const component of node.components) {
      if (component?.classId !== 120) continue
      remaining -= component.range.length
      if (remaining < 0 || lines.length >= 4096)
        throw new RangeError('LineRenderer budget exceeded')
      if (file.types[component.typeIndex]?.nodes?.[0]?.type !== 'LineRenderer')
        throw new Error('Expected LineRenderer at ' + component.pathId)
      const data = await readObjectFields(source, file, component.pathId, signal)
      lines.push(line(data, node, file))
    }
  }
  return lines
}
