import { makerComponentReader } from '../../src/assets/makerComponents'
import { readMakerDynamics } from '../../src/assets/makerDynamics'
import { makerAnimationPaths } from '../../src/assets/makerIdle'
import { createRigReader } from '../../src/assets/rig'
import { readSerializedFile } from '../../src/assets/serialized'
import { memorySource } from '../../src/io/source'
import { words } from './archive'
import { treeBuilder } from './linkedBundle'
import { gameObjectType } from './prefabFixture'
import { assembleScene, floats, label, pointer, sceneRecords } from './sceneFixture'

function scriptType() {
  const { field, string, build } = treeBuilder()
  field(0, 'MonoScript', 'Base')
  for (const name of ['m_ClassName', 'm_Namespace', 'm_AssemblyName']) string(1, name)
  return Buffer.concat([words(115), Buffer.of(0, 255, 255), Buffer.alloc(16), build()])
}

function componentType() {
  const { field, string, build } = treeBuilder()
  function link(n: number, type: string, key: string) {
    field(n, 'PPtr<' + type + '>', key, 12)
    field(n + 1, 'int', 'm_FileID', 4)
    field(n + 1, 'SInt64', 'm_PathID', 8)
  }
  function array(n: number, key: string) {
    field(n, 'vector', key)
    field(n + 1, 'Array', 'Array')
    field(n + 2, 'int', 'size', 4)
  }
  function point(n: number, name: string) {
    field(n, 'Vector3f', name, 12)
    for (const axis of 'xyz') field(n + 1, 'float', axis, 4)
  }
  function response(n: number, prefix = '') {
    for (const key of ['Damping', 'Elasticity', 'Stiffness', 'Inert'])
      field(n, 'float', prefix + key, 4)
  }
  field(0, 'MonoBehaviour', 'Base')
  link(1, 'GameObject', 'm_GameObject')
  field(1, 'UInt8', 'm_Enabled', 1, true)
  link(1, 'MonoScript', 'm_Script')
  link(1, '$Transform', 'Root')
  field(1, 'float', 'UpdateRate', 4)
  field(1, 'float', 'ReflectSpeed', 4)
  field(1, 'int', 'HeavyLoopMaxCount', 4)
  point(1, 'Gravity')
  point(1, 'Force')
  array(1, 'Colliders')
  link(3, '$Component', 'data')
  array(1, 'Bones')
  link(3, '$Transform', 'data')
  array(1, 'Patterns')
  field(3, 'Pattern', 'data')
  string(4, 'Name')
  point(4, 'Gravity')
  point(4, 'EndOffset')
  response(4, 'EndOffset')
  array(4, 'Params')
  field(6, 'Parameter', 'data')
  string(7, 'Name')
  link(7, '$Transform', 'RefTransform')
  field(7, 'UInt8', 'IsRotationCalc', 1, true)
  response(7)
  field(7, 'float', 'NextBoneLength', 4)
  field(7, 'float', 'CollisionRadius', 4)
  field(7, 'UInt8', 'IsMoveLimit', 1, true)
  point(7, 'MoveLimitMin')
  point(7, 'MoveLimitMax')
  field(7, 'float', 'KeepLengthLimitMin', 4)
  field(7, 'float', 'KeepLengthLimitMax', 4)
  field(7, 'UInt8', 'IsCrush', 1, true)
  for (const key of ['CrushMoveAreaMin', 'CrushMoveAreaMax', 'CrushAddXYMin', 'CrushAddXYMax'])
    field(7, 'float', key, 4)
  field(1, 'int', 'PtnNo', 4)
  return Buffer.concat([words(114), Buffer.of(0, 255, 255), Buffer.alloc(32), build()])
}

type Fault =
  | 'root'
  | 'cross'
  | 'owner'
  | 'duplicate'
  | 'number'
  | 'pattern'
  | 'length'
  | 'flag'
  | 'namespace'
  | 'assembly'

/** Independently serialized branches, deliberately different component and node orders. */
export async function dynamicsFixture(fault?: Fault) {
  const scene = sceneRecords()
  scene.classes[0] = gameObjectType()
  const script = scene.classes.push(scriptType()) - 1
  const behavior = scene.classes.push(componentType()) - 1
  scene.objects = [
    {
      id: 7n,
      index: script,
      data: Buffer.concat([
        label('DynamicBone_Ver02'),
        label(fault === 'namespace' ? 'Other' : ''),
        label(fault === 'assembly' ? 'Other.dll' : 'Assembly-CSharp.dll'),
      ]),
    },
  ]
  const nodes: { name: string; parent: number; children: number[] }[] = []
  const object = (i: number) => BigInt(100 + i)
  const transform = (i: number) => 9007199254740995n + BigInt(i)
  function add(name: string, parent: number) {
    const i = nodes.length
    if (parent >= 0) nodes[parent]!.children.push(i)
    nodes.push({ name, parent, children: [] })
    return i
  }
  const owner = add('p_cf_body_bone', -1)
  const branches: { root: number; bones: number[]; refs: number[] }[] = []
  for (const side of ['L', 'R'])
    for (const bust of [false, true]) {
      const root = add('cf_d_' + (bust ? 'bust' : 'siri') + '01_' + side, owner)
      const first = bust ? add('cf_j_bust01_' + side, root) : root
      const bones = [first],
        refs = [first]
      for (const part of bust ? ['bust02', 'bust03'] : ['siri']) {
        const parent = add('bridge', bones.at(-1)!)
        const name = 'cf_j_' + part + '_' + side
        bones.push(add(name, parent))
        refs.push(add(name + '_01', parent))
      }
      branches.push({ root, bones, refs })
    }
  const order = [2, 1, 0, fault === 'duplicate' ? 1 : 3]
  const ids = order.map((index, i) => {
    const { root, bones, refs } = branches[index]!
    const anchor = index === 2 ? branches[0]!.root : root
    const profile = (p: number) => {
      const rows = bones.map((bone, j) =>
        Buffer.concat([
          label(nodes[bone]!.name),
          pointer(
            transform(
              fault === 'cross' && i === 0 && j === 1 && p === 2 ? branches[0]!.refs[j]! : refs[j]!,
            ),
          ),
          words(fault === 'flag' ? 2 : Number(j === 1)),
          floats(p / 4, j / 4, 0.125, 0.25, 2, 0.25),
          words(1),
          floats(-1, -2, -3, 1, 2, 3, -0.25, 0.25),
          words(1),
          floats(-0.75, 0.75, 0.125, 0.625),
        ]),
      )
      if (fault === 'length' && p === 1) rows.pop()
      return Buffer.concat([
        label('Profile ' + p),
        floats(0, p, -1, p, 0, 0, 0.25, 0.5, 0.75, 0.125),
        words(rows.length),
        ...rows,
      ])
    }
    const id = BigInt(-100 - i)
    scene.objects.push({
      id,
      index: behavior,
      data: Buffer.concat([
        pointer(object(fault === 'owner' ? 1 : owner)),
        words(1),
        pointer(7n),
        pointer(transform(fault === 'root' && i === 1 ? owner : anchor)),
        floats(fault === 'number' ? NaN : 24, 1.25),
        words(3),
        floats(0, 1, 0, 1, 2, 3),
        words(0, bones.length),
        ...bones.map((k) => pointer(transform(k))),
        words(3),
        ...[0, 1, 2].map(profile),
        words(fault === 'pattern' ? 3 : 0),
      ]),
    })
    return id
  })
  for (const [i, { name, parent, children }] of nodes.entries()) {
    const components = [transform(i), ...(i === owner ? ids : [])]
    scene.objects.push(
      {
        id: object(i),
        index: 0,
        data: Buffer.concat([
          words(components.length),
          ...components.map(pointer),
          words(0),
          label(name),
          words(1),
        ]),
      },
      {
        id: transform(i),
        index: 1,
        data: Buffer.concat([
          pointer(object(i)),
          floats(0, 0, 0, 1, 1, 1, 0, 0, 0, 1),
          words(children.length),
          ...children.map((k) => pointer(transform(k))),
          pointer(parent < 0 ? 0n : transform(parent)),
        ]),
      },
    )
  }
  const source = memorySource(assembleScene(scene, [7n]).file)
  const file = await readSerializedFile(source)
  const hierarchy = await createRigReader(source, file).prefab(object(owner))
  const paths = makerAnimationPaths(hierarchy.nodes.values(), new Map()).hierarchy
  const scripts = await makerComponentReader(source, file)(hierarchy.nodes.get(transform(owner))!)
  const dynamics = readMakerDynamics(scripts.all('DynamicBone_Ver02'), paths)
  return {
    dynamics,
    source,
    nodes: nodes.map((n) => ({ ...n, local: Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1) })),
  }
}
