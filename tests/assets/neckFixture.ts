import { words } from './archive'
import { controllerScript } from './faceFixture'
import { treeBuilder } from './linkedBundle'
import { assembleScene, floats, label, pointer, sceneRecords } from './sceneFixture'

type Fault =
  | 'script'
  | 'owner'
  | 'cross'
  | 'ambiguous'
  | 'missing'
  | 'disabled'
  | 'curve'
  | 'limits'
  | 'state'
  | 'parameter'
  | 'head'
  | 'base'

/** Two separately rooted bodies. The low-detail controller comes first. */
export function neckFixture(fault?: Fault) {
  const scene = sceneRecords()
  const script = controllerScript(fault === 'script' ? 'Other' : 'NeckLookCalcVer2')
  const { field, build } = treeBuilder()
  function link(level: number, type: string, name: string) {
    field(level, 'PPtr<' + type + '>', name, 12)
    field(level + 1, 'int', 'm_FileID', 4)
    field(level + 1, 'SInt64', 'm_PathID', 8)
  }
  function array(level: number, type: string, name: string) {
    field(level, type, name)
    field(level + 1, 'Array', 'Array')
    field(level + 2, 'int', 'size', 4)
    field(level + 2, type, 'data')
  }
  field(0, 'MonoBehaviour', 'Base')
  link(1, 'GameObject', 'm_GameObject')
  link(1, 'MonoScript', 'm_Script')
  for (const flag of ['m_Enabled', 'isEnabled', 'skipCalc']) field(1, 'UInt8', flag, 1, true)
  link(1, '$Transform', 'transformAim')
  link(1, '$Transform', 'boneCalcAngle')
  array(1, 'NeckObjectVer2', 'aBones')
  link(4, '$Transform', 'neckBone')
  link(4, '$Transform', 'referenceCalc')
  field(1, 'float', 'changeTypeLeapTime', 4)
  field(1, 'float', 'calcLerp', 4)
  field(1, 'AnimationCurve', 'changeTypeLerpCurve')
  array(2, 'Keyframe', 'm_Curve')
  for (const name of ['time', 'value', 'inSlope', 'outSlope']) field(5, 'float', name, 4)
  array(1, 'NeckTypeStateVer2', 'neckTypeStates')
  field(4, 'int', 'lookType', 4)
  field(4, 'UInt8', 'isLimitBreakBackup', 1, true)
  for (const name of [
    'leapSpeed',
    'hAngleLimit',
    'vAngleLimit',
    'limitBreakCorrectionValue',
    'limitAway',
  ])
    field(4, 'float', name, 4)
  array(4, 'NeckLimitParameter', 'aParam')
  for (const name of ['min', 'max', 'up', 'down']) field(7, 'float', name + 'BendingAngle', 4)
  scene.objects = [{ id: 115n, index: scene.classes.length, data: script.data }]
  const index = scene.classes.length + 1
  scene.classes.push(
    script.type,
    Buffer.concat([words(114), Buffer.of(0, 255, 255), Buffer.alloc(32), build()]),
  )
  for (const detailed of [false, true]) {
    const base = detailed ? 9007199254741100n : 200n
    const bone = (i: number) => base + BigInt(i)
    const obj = (i: number) => bone(i) + 20n
    const control = base + 40n
    const high = detailed ? fault !== 'missing' : fault === 'ambiguous'
    const names = [
      high ? 'p_cf_body_bone' : 'p_cf_body_bone_low',
      'spine',
      'neck',
      'head',
      'scale',
      'aim',
      'reference',
      'offset',
      'base',
    ]
    const parents = [-1, 0, 1, 2, 3, 4, 2, 1, 7]
    for (const [i, name] of names.entries()) {
      const components = [pointer(bone(i))]
      if (i === 2) components.push(pointer(control))
      const children = parents.flatMap((p, j) => (p === i ? [pointer(bone(j))] : []))
      scene.objects.push(
        {
          id: obj(i),
          index: 0,
          data: Buffer.concat([words(components.length), ...components, label(name)]),
        },
        {
          id: bone(i),
          index: 1,
          data: Buffer.concat([
            pointer(obj(i)),
            floats(0, 0, 0, 1, 1, 1, 0, 0, 0, 1),
            words(children.length),
            ...children,
            pointer(i ? bone(parents[i]!) : 0n),
          ]),
        },
      )
    }
    const count = fault === 'state' ? 3 : 4
    const states = Array.from({ length: count }, (_, i) => {
      const params = [floats(-15, 25, -20, 15), floats(-10, fault === 'limits' ? -11 : 15, -10, 5)]
      if (fault === 'parameter') params.pop()
      return Buffer.concat([
        words([3, 1, 2, 0][i]!, 0),
        floats(detailed ? 4 : 9, 60, 55, 3, 5),
        words(params.length),
        ...params,
      ])
    })
    const data = Buffer.concat([
      pointer(obj(fault === 'owner' ? 1 : 2)),
      pointer(115n),
      words(1, fault === 'disabled' ? 0 : 1, 0),
      pointer(detailed && fault === 'cross' ? 205n : bone(5)),
      pointer(bone(8)),
      words(2),
      pointer(bone(2)),
      pointer(bone(fault === 'base' ? 7 : 8)),
      pointer(bone(fault === 'head' ? 5 : 3)),
      pointer(bone(6)),
      floats(0.5, 1),
      words(2),
      floats(0, 0, 1, 2, fault === 'curve' ? 0 : 1, 1, 0, 0),
      words(count),
      ...states,
    ])
    scene.objects.push({ id: control, index, data })
  }
  return assembleScene(scene).bundle
}
