import { words } from './archive'
import { treeBuilder } from './linkedBundle'
import { installMaterial } from './materialFixture'
import { meshFixture } from './meshFixture'
import { child, parent, renderer } from './rigFixture'
import { assembleScene, floats, label, pointer, sceneRecords } from './sceneFixture'
import { bundleDirectory } from './textureFixture'

function record(id: number, name: string) {
  const { field, string, build } = treeBuilder()
  field(0, name, 'Base')
  function link(level: number, type: string, key: string) {
    field(level, 'PPtr<' + type + '>', key, 12)
    field(level + 1, 'int', 'm_FileID', 4)
    field(level + 1, 'SInt64', 'm_PathID', 8)
  }
  function vector(key: string) {
    field(1, 'vector', key)
    field(2, 'Array', 'Array')
    field(3, 'int', 'size', 4)
  }
  if (id === 1) {
    vector('m_Component')
    field(3, 'ComponentPair', 'data', 12)
    link(4, 'Component', 'component')
    field(1, 'unsigned int', 'm_Layer', 4)
    string(1, 'm_Name')
    field(1, 'bool', 'm_IsActive', 1, true)
  } else {
    link(1, 'GameObject', 'm_GameObject')
    if (id === 33) link(1, 'Mesh', 'm_Mesh')
    else {
      field(1, 'bool', 'm_Enabled', 1, true)
      vector('m_Materials')
      link(3, 'Material', 'data')
      link(1, 'Mesh', 'm_AdditionalVertexStreams')
    }
  }
  return Buffer.concat([words(id), Buffer.of(0, 255, 255), Buffer.alloc(16), build()])
}

export function gameObjectType() {
  return record(1, 'GameObject')
}

type Fault =
  | 'filter'
  | 'owner'
  | 'component'
  | 'streams'
  | 'brokenChild'
  | 'bone'
  | 'layer'
  | 'flag'
  | 'other'
  | 'shader'

/** One inactive root with skins and a rigid child, plus an independent empty root. */
export function prefabFixture(
  fault?: Fault,
  addScripts?: (scene: ReturnType<typeof sceneRecords>) => bigint[],
) {
  const scene = sceneRecords()
  const { classes, objects } = scene
  classes[0] = gameObjectType()
  const filter = classes.push(record(33, 'MeshFilter')) - 1
  const rigid = classes.push(record(23, 'MeshRenderer')) - 1
  // The preload hint omits some required components, repeats one and
  // includes a material and another root. It never defines the subtree.
  const directory = bundleDirectory(
    [
      ['items/coat.prefab', 1n],
      ['items/coat_low.prefab', 71n],
      ['items/empty.prefab', 71n],
    ],
    [child, child, parent, 1n, 2n, renderer, 33n, 71n, 21n],
  )
  const root = classes.push(directory.type) - 1
  function get(id: bigint) {
    return objects.find((o) => o.id === id)!
  }
  installMaterial(scene, fault === 'shader' ? { shader: 43n } : {})
  floats(2, -3, 1).copy(get(parent).data, 12)
  floats(-1, 4, 0).copy(get(child).data, 12)
  get(1n).data = Buffer.concat([
    get(1n).data.subarray(0, 40),
    words(7),
    label('Main'),
    words(fault === 'flag' ? 2 : 0),
  ])
  const links = [child, 0n, 23n, fault === 'filter' ? 0n : 33n]
  if (fault === 'component') links.push(renderer)
  get(2n).data = Buffer.concat([
    words(links.length),
    ...links.map(pointer),
    words(fault === 'layer' ? 32 : 3),
    label('Trim'),
    words(1),
  ])
  const plain = meshFixture({ skin: false })
  objects.push(
    {
      id: 23n,
      index: rigid,
      data: Buffer.concat([
        pointer(2n),
        words(0, 2),
        pointer(0n),
        pointer(21n),
        pointer(fault === 'streams' ? 43n : 0n),
      ]),
    },
    {
      id: 33n,
      index: filter,
      data: Buffer.concat([pointer(fault === 'owner' ? 1n : 2n), pointer(45n)]),
    },
    { id: 45n, index: 3, data: plain.bytes.subarray(plain.body) },
    {
      id: 71n,
      index: 0,
      data: Buffer.concat([words(1), pointer(72n), words(0), label('Empty'), words(1)]),
    },
    {
      id: 72n,
      index: 1,
      data: Buffer.concat([
        pointer(71n),
        floats(0, 0, 0, 1, 1, 1, 0, 0, 0, 1),
        words(0),
        pointer(fault === 'other' ? parent : 0n),
      ]),
    },
    { id: 80n, index: root, data: directory.data },
  )
  if (fault === 'bone') get(renderer).data.writeBigInt64LE(72n, 36)
  if (fault === 'brokenChild') get(child).data.writeBigInt64LE(0n, 60)
  const scripts = addScripts?.(scene)
  return assembleScene(scene, scripts).bundle
}
