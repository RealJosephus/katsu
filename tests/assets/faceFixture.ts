import { words } from './archive'
import { treeBuilder } from './linkedBundle'
import { assembleScene, floats, label, pointer, sceneRecords, wing } from './sceneFixture'

type Fault =
  'script' | 'hash' | 'owner' | 'channel' | 'overlap' | 'pointer' | 'frequency' | 'disabled'

export function controllerScript(name: string, malformedHash = false) {
  const { field, string, build } = treeBuilder()
  field(0, 'MonoScript', 'Base')
  field(1, 'Hash128', 'm_PropertiesHash', 16)
  for (let i = 0; i < 16; i++)
    field(2, 'UInt8', 'bytes[' + (i === 15 && malformedHash ? 16 : i) + ']', 1)
  string(1, 'm_ClassName')
  string(1, 'm_Namespace')
  string(1, 'm_AssemblyName')
  return {
    type: Buffer.concat([words(115), Buffer.of(0, 255, 255), Buffer.alloc(16), build()]),
    data: Buffer.concat([Buffer.alloc(16), label(name), label(''), label('Assembly-CSharp.dll')]),
  }
}

export function faceController(fault?: Fault, root = 1n, firstTarget = root) {
  const { field, build } = treeBuilder()
  function link(level: number, type: string, name: string) {
    field(level, 'PPtr<' + type + '>', name, 12)
    field(level + 1, 'int', 'm_FileID', 4)
    field(level + 1, 'SInt64', 'm_PathID', 8)
  }
  field(0, 'MonoBehaviour', 'Base')
  link(1, 'GameObject', 'm_GameObject')
  link(1, 'MonoScript', 'm_Script')
  field(1, 'UInt8', 'm_Enabled', 1, true)
  field(1, 'FBSBlinkControl', 'BlinkCtrl')
  field(2, 'UInt8', 'BlinkFrequency', 1, true)
  field(2, 'float', 'BaseSpeed', 4)
  const parts = [
    pointer(root),
    pointer(115n),
    words(fault === 'disabled' ? 0 : 1, fault === 'frequency' ? 0 : 24),
    floats(0.125),
  ]
  for (const [i, name] of ['Eyebrow', 'Eyes', 'Mouth'].entries()) {
    field(1, 'FBSCtrl' + name, name + 'Ctrl')
    field(2, 'FBSTargetInfo', 'FBSTarget')
    field(3, 'Array', 'Array')
    field(4, 'int', 'size', 4)
    field(4, 'FBSTargetInfo', 'data')
    link(5, '$GameObject', 'ObjTarget')
    field(5, 'CloseOpen', 'PtnSet')
    field(6, 'Array', 'Array')
    field(7, 'int', 'size', 4)
    field(7, 'CloseOpen', 'data', 8)
    field(8, 'int', 'Close', 4)
    field(8, 'int', 'Open', 4)
    for (const k of ['OpenMin', 'OpenMax', 'FixedRate']) field(2, 'float', k, 4)
    const target = fault === 'pointer' ? 8n : fault === 'overlap' ? root : firstTarget + BigInt(i)
    parts.push(
      words(1),
      pointer(target),
      words(2, 0, 1, 1, fault === 'channel' ? 2 : 1),
      floats(0, 1, -1),
    )
    if (i === 0) {
      field(2, 'UInt8', 'SyncBlink', 1, true)
      parts.push(words(1))
    }
  }
  for (const axis of ['Up', 'Down', 'Side']) field(1, 'float', 'EyeLook' + axis + 'Correct', 4)
  parts.push(floats(0, 0.25, 0.125))
  return {
    type: Buffer.concat([words(114), Buffer.of(0, 255, 255), Buffer.alloc(32), build()]),
    data: Buffer.concat(parts),
  }
}

/** Three independent renderers, including a repeated mesh and a pattern
 * where the open and closed states reference the same channel. */
export function faceFixture(fault?: Fault) {
  const scene = sceneRecords()
  const a = controllerScript(fault === 'script' ? 'Other' : 'FaceBlendShape', fault === 'hash'),
    b = faceController(fault)
  scene.objects = [
    { id: 115n, index: scene.classes.length, data: a.data },
    { id: 114n, index: scene.classes.length + 1, data: b.data },
    { id: 43n, index: 3, data: wing(true) },
    { id: 44n, index: 3, data: wing(false) },
  ]
  scene.classes.push(a.type, b.type)
  for (const id of [1n, 2n, 3n]) {
    const renderer = id + 9007199254740993n
    const links = id === 1n ? [pointer(renderer), pointer(114n)] : [pointer(renderer)]
    scene.objects.push(
      { id, index: 0, data: Buffer.concat([words(links.length), ...links, label('Part ' + id)]) },
      {
        id: renderer,
        index: 2,
        data: Buffer.concat([
          words(1),
          pointer(fault === 'owner' ? 1n : id),
          pointer(id === 2n ? 44n : 43n),
          words(0, 0, 0),
          pointer(0n),
        ]),
      },
    )
  }
  return assembleScene(scene).bundle
}
