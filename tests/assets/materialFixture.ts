import { words } from './archive'
import { treeBuilder } from './linkedBundle'
import { floats, label, pointer, sceneRecords } from './sceneFixture'
import { textureType } from './textureFixture'

type Options = {
  image?: { width: number; height: number; count: number; format: number; pixels: Buffer }
  shader?: bigint
  texture?: bigint
  textureFile?: number
  spareTexture?: bigint
  queue?: number
  queues?: string[]
  fault?: 'name' | 'default' | 'conflict' | 'shape' | 'nan' | 'flag'
}

function typeTree(id: number, root: string) {
  const { build, string, field } = treeBuilder()
  field(0, root, 'Base')
  string(1, 'm_Name')
  function link(level: number, type: string, key: string) {
    field(level, 'PPtr<' + type + '>', key, 12)
    field(level + 1, 'int', 'm_FileID', 4)
    field(level + 1, 'SInt64', 'm_PathID', 8)
  }
  function array(level: number, name: string, map = false) {
    field(level, map ? 'map' : 'vector', name)
    field(level + 1, 'Array', 'Array')
    field(level + 2, 'int', 'size', 4)
    if (map) {
      field(level + 2, 'pair', 'data')
      string(level + 3, 'first')
    }
  }
  function tags(level: number, name: string) {
    array(level, name, true)
    string(level + 3, 'second')
  }
  function finish() {
    return Buffer.concat([words(id), Buffer.of(0, 255, 255), Buffer.alloc(16), build()])
  }
  return { field, string, link, array, tags, finish }
}

function materialType() {
  const { field, string, link, array, tags, finish } = typeTree(21, 'Material')
  link(1, 'Shader', 'm_Shader')
  string(1, 'm_ShaderKeywords')
  field(1, 'unsigned int', 'm_LightmapFlags', 4)
  field(1, 'bool', 'm_EnableInstancingVariants', 1)
  field(1, 'bool', 'm_DoubleSidedGI', 1, true)
  field(1, 'int', 'm_CustomRenderQueue', 4)
  tags(1, 'stringTagMap')
  array(1, 'disabledShaderPasses')
  string(3, 'data')
  field(1, 'UnityPropertySheet', 'm_SavedProperties')
  array(2, 'm_TexEnvs', true)
  field(5, 'UnityTexEnv', 'second')
  link(6, 'Texture', 'm_Texture')
  for (const v of ['m_Scale', 'm_Offset']) {
    field(6, 'Vector2f', v, 8)
    for (const name of 'xy') field(7, 'float', name, 4)
  }
  array(2, 'm_Floats', true)
  field(5, 'float', 'second', 4)
  array(2, 'm_Colors', true)
  field(5, 'ColorRGBA', 'second', 16)
  for (const name of 'rgba') field(6, 'float', name, 4)
  return finish()
}

function shaderType(fault: Options['fault']) {
  const { field, string, array, tags, finish } = typeTree(48, 'Shader')
  field(1, 'SerializedShader', 'm_ParsedForm')
  field(2, 'SerializedProperties', 'm_PropInfo')
  array(3, 'm_Props')
  field(5, 'SerializedProperty', 'data')
  string(6, 'm_Name')
  string(6, fault === 'name' ? 'm_Alias[0]' : 'm_Description')
  array(6, 'm_Attributes')
  string(8, 'data')
  field(6, 'int', 'm_Type', 4)
  field(6, 'unsigned int', fault === 'conflict' ? 'm_DefValue' : 'm_Flags', 4)
  for (let i = 0; i < 4; i++) {
    const name = 'm_DefValue'
    if (fault === 'shape' && i === 3) continue
    field(6, 'float', name + '[' + (fault === 'default' ? 0 : i) + ']', 4)
  }
  field(6, 'SerializedTextureProperty', 'm_DefTexture')
  string(7, 'm_DefaultName')
  field(7, 'int', 'm_TexDim', 4)
  array(2, 'm_SubShaders')
  field(4, 'SerializedSubShader', 'data')
  field(5, 'SerializedTagMap', 'm_Tags')
  tags(6, 'tags')
  field(5, 'int', 'm_LOD', 4)
  string(2, 'm_Name')
  string(2, 'm_FallbackName')
  return finish()
}

export const paintId = -9007199254740997n

export function installMaterial(scene: ReturnType<typeof sceneRecords>, options: Options = {}) {
  const {
    shader = 48n,
    texture = paintId,
    queue = -1,
    queues = ['Transparent+40'],
    fault,
  } = options
  const { classes, objects } = scene
  const target = objects.find((o) => o.id === 21n)!
  const imageLink = pointer(texture)
  imageLink.writeInt32LE(options.textureFile ?? 0)
  classes[target.index] = materialType()
  target.data = Buffer.concat([
    label('Weave'),
    pointer(shader),
    label('A B'),
    words(4, fault === 'flag' ? 2 : 1, queue >>> 0),
    words(1),
    label('RenderType'),
    label('Fabric'),
    words(1),
    label('ShadowCaster'),
    words(3),
    label('_Cloth'),
    imageLink,
    floats(-1, 2, 0.5, -0.25),
    label('_Unassigned'),
    pointer(0n),
    floats(1, 1, 0, 0),
    label('_Missing'),
    pointer(options.spareTexture ?? 999n),
    floats(1, 1, 0, 0),
    words(5),
    label('_Width'),
    floats(fault === 'nan' ? NaN : 2),
    label('_Old'),
    floats(5),
    label('_Old'),
    floats(7),
    label('_Tint'),
    floats(8),
    label('_Twice'),
    floats(9),
    words(1),
    label('_Tint'),
    floats(0.5, 2, -1, 1),
  ])
  function prop(name: string, type: number) {
    return Buffer.concat([
      label(name),
      label('Label'),
      words(1),
      label('Extra'),
      words(type, 2),
      fault === 'shape' ? floats(1, 0.5, 0) : floats(1, 0.5, 0, 1),
      label('white'),
      words(2),
    ])
  }
  const data = Buffer.concat([
    label(''),
    words(5),
    prop('_Cloth', 4),
    prop('_Tint', 0),
    prop('_Width', 3),
    prop('_Twice', 2),
    prop('_Twice', 2),
    words(queues.length),
    ...queues.flatMap((q) => [
      ...(q ? [words(1), label('QUEUE'), label(q)] : [words(0)]),
      words(150),
    ]),
    label('Example/Fabric'),
    label('Example/Basic'),
  ])
  const image = options.image ?? {
    width: 4,
    height: 4,
    count: 1,
    format: 10,
    pixels: Buffer.of(0, 248, 0, 0, 0, 0, 0, 0),
  }
  const { width, height, count, format, pixels } = image
  const picture = Buffer.concat([
    label('Cloth'),
    words(width, height, pixels.length, format, count, 1, 2, 1, 0, 1, 1, 0, pixels.length),
    pixels,
    Buffer.alloc((4 - (pixels.length % 4)) % 4),
    words(0, 0),
    label(''),
  ])
  const pictureType = classes.push(textureType(true)) - 1
  objects.push(
    { id: 48n, index: classes.push(shaderType(fault)) - 1, data },
    {
      id: paintId,
      index: pictureType,
      data: picture,
    },
    { id: 49n, index: pictureType, data: Buffer.concat([label('Cloth'), Buffer.alloc(65536)]) },
  )
}
