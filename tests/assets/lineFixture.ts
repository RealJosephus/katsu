import { words } from './archive'
import { treeBuilder } from './linkedBundle'
import { floats, pointer } from './sceneFixture'

export function lineFixture(fault?: 'owner' | 'material' | 'gradient') {
  const { field, build } = treeBuilder()
  function ref(level: number, type: string, key: string) {
    field(level, 'PPtr<' + type + '>', key, 12)
    field(level + 1, 'int', 'm_FileID', 4)
    field(level + 1, 'SInt64', 'm_PathID', 8)
  }
  function array(level: number, key: string) {
    field(level, 'vector', key)
    field(level + 1, 'Array', 'Array')
    field(level + 2, 'int', 'size', 4)
  }
  field(0, 'LineRenderer', 'Base')
  ref(1, 'GameObject', 'm_GameObject')
  field(1, 'bool', 'm_Enabled', 1, true)
  array(1, 'm_Materials')
  ref(3, 'Material', 'data')
  array(1, 'm_Positions')
  field(3, 'Vector3f', 'data', 12)
  for (const axis of 'xyz') field(4, 'float', axis, 4)
  field(1, 'LineParameters', 'm_Parameters')
  field(2, 'float', 'widthMultiplier', 4)
  field(2, 'AnimationCurve', 'widthCurve')
  array(3, 'm_Curve')
  field(5, 'Keyframe', 'data', 16)
  for (const name of ['time', 'value', 'inSlope', 'outSlope']) field(6, 'float', name, 4)
  for (const key of ['m_PreInfinity', 'm_PostInfinity', 'm_RotationOrder']) field(3, 'int', key, 4)
  field(2, 'Gradient', 'colorGradient')
  const keys = []
  for (let i = 0; i < 8; i++) {
    field(3, 'ColorRGBA', 'key' + i, 16)
    for (const c of 'rgba') field(4, 'float', c, 4)
    keys.push(floats(i, 0.5, -1, 1))
  }
  const times = Buffer.alloc(32)
  for (const [j, key] of ['ctime', 'atime'].entries()) {
    for (let i = 0; i < 8; i++) {
      field(3, 'UInt16', key + i, 2)
      times.writeUInt16LE(40000 * j + 3 * i, 16 * j + 2 * i)
    }
  }
  field(3, 'int', 'm_Mode', 4)
  field(3, 'UInt8', 'm_NumColorKeys', 1)
  field(3, 'UInt8', 'm_NumAlphaKeys', 1, true)
  for (const key of ['numCornerVertices', 'numCapVertices', 'alignment', 'textureMode'])
    field(2, 'int', key, 4)
  field(1, 'bool', 'm_UseWorldSpace', 1)
  field(1, 'bool', 'm_Loop', 1)
  return {
    type: Buffer.concat([words(120), Buffer.of(0, 255, 255), Buffer.alloc(16), build()]),
    data: Buffer.concat([
      pointer(fault === 'owner' ? 2n : 1n),
      words(1, 2),
      pointer(0n),
      pointer(fault === 'material' ? 1n : 21n),
      words(2),
      floats(0, 0, 1, 1, -1, 2),
      floats(0.5),
      words(1),
      floats(0, 1, 0.25, 2),
      words(2, 2, 4),
      ...keys,
      times,
      words(1),
      Buffer.of(2, fault === 'gradient' ? 9 : 3, 0, 0),
      words(1, 2, 0, 3),
      Buffer.of(0, 1),
    ]),
  }
}
