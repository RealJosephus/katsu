import { words } from './archive'
import { controllerScript } from './faceFixture'
import { treeBuilder } from './linkedBundle'
import { assembleScene, floats, label, pointer, sceneRecords } from './sceneFixture'

type Fault =
  | 'script'
  | 'side'
  | 'duplicate'
  | 'owner'
  | 'orphan'
  | 'range'
  | 'states'
  | 'transform'
  | 'basis'
  | 'speed'
  | 'limit'
  | 'spacing'
  | 'parent'
  | 'center'
export function gazeFixture(fault?: Fault) {
  const { field, build } = treeBuilder()
  const scene = sceneRecords()
  const script = controllerScript(fault === 'script' ? 'Other' : 'EyeLookCalc')
  const bones = [9007199254740993n, 502n, 503n, -9007199254740995n] as const
  function link(level: number, type: string, name: string) {
    field(level, 'PPtr<' + type + '>', name, 12)
    field(level + 1, 'int', 'm_FileID', 4)
    field(level + 1, 'SInt64', 'm_PathID', 8)
  }
  field(0, 'MonoBehaviour', 'Base')
  link(1, 'GameObject', 'm_GameObject')
  link(1, 'MonoScript', 'm_Script')
  field(1, 'UInt8', 'm_Enabled', 1, true)
  link(1, '$Transform', 'rootNode')
  link(1, '$Transform', 'trfCenter')
  field(1, 'UInt8', 'correct', 1, true)
  field(1, 'float', 'centerEyeLength', 4)
  field(1, 'float', 'sorasiRate', 4)
  for (const name of ['headLookVector', 'headUpVector']) {
    field(1, 'Vector3f', name, 12)
    for (const axis of 'xyz') field(2, 'float', axis, 4)
  }
  field(1, 'EyeObject', 'eyeObjs')
  field(2, 'Array', 'Array')
  field(3, 'int', 'size', 4)
  field(3, 'EyeObject', 'data', 16)
  field(4, 'int', 'eyeLR', 4)
  link(4, '$Transform', 'eyeTransform')
  field(1, 'EyeTypeState', 'eyeTypeStates')
  field(2, 'Array', 'Array')
  field(3, 'int', 'size', 4)
  field(3, 'EyeTypeState', 'data', 52)
  field(4, 'int', 'lookType', 4)
  for (const key of ['min', 'max', 'up', 'down']) field(4, 'float', key + 'BendingAngle', 4)
  for (const name of [
    'thresholdAngleDifference',
    'bendingMultiplier',
    'maxAngleDifference',
    'leapSpeed',
    'forntTagDis',
    'nearDis',
    'hAngleLimit',
    'vAngleLimit',
  ])
    field(4, 'float', name, 4)
  const count = fault === 'states' ? 3 : 4
  const data = Buffer.concat([
    pointer(fault === 'owner' ? 2n : 1n),
    pointer(115n),
    words(1),
    pointer(bones[0]),
    pointer(bones[1]),
    words(1),
    floats(fault === 'spacing' ? -1 : 0.0625, 0.75, 0, 0, 1, 0, fault === 'basis' ? 0 : 1, 0),
    words(2, 0),
    pointer(bones[2]),
    words(fault === 'side' ? 0 : 1),
    pointer(fault === 'duplicate' ? bones[2] : fault === 'transform' ? 3n : bones[3]),
    words(count),
    ...Array.from({ length: count }, (_, i) =>
      Buffer.concat([
        words(4 - i),
        floats(
          -24,
          16 + i,
          -20,
          fault === 'range' ? -10 : 10,
          1,
          0.5,
          15,
          fault === 'speed' ? -1 : 8 + i,
          12,
          1.5,
          75,
          fault === 'limit' ? 190 : 80,
        ),
      ]),
    ),
  ])
  scene.objects = [
    { id: 115n, index: scene.classes.length, data: script.data },
    { id: 114n, index: scene.classes.length + 1, data },
  ]
  scene.classes.push(
    script.type,
    Buffer.concat([words(114), Buffer.of(0, 255, 255), Buffer.alloc(32), build()]),
  )
  for (const [i, bone] of bones.entries()) {
    const id = BigInt(i + 1)
    const components = [pointer(bone)]
    if (i === (fault === 'owner' ? 1 : 0)) components.push(pointer(114n))
    if (i === 2 && fault === 'orphan') components.length = 0
    const children =
      i === 0
        ? fault === 'center'
          ? bones.slice(1)
          : [bones[1]]
        : i === 1 && fault !== 'center'
          ? bones.slice(2)
          : []
    scene.objects.push(
      {
        id,
        index: 0,
        data: Buffer.concat([words(components.length), ...components, label('Target ' + i)]),
      },
      {
        id: bone,
        index: 1,
        data: Buffer.concat([
          pointer(id),
          floats(0, 0, 0, 1, 1, 1, 0, 0, i === 1 ? 0.6 : 0, i === 1 ? 0.8 : 1),
          words(children.length),
          ...children.map(pointer),
          pointer(
            i === 0
              ? 0n
              : i === 1 || fault === 'center'
                ? bones[0]
                : fault === 'parent'
                  ? bone
                  : bones[1],
          ),
        ]),
      },
    )
  }
  return assembleScene(scene).bundle
}
