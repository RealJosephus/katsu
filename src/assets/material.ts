import { assertOrigin, type ByteSource } from '../io/source'
import { readObjectFields, type ObjectFields } from './objectFields'
import type { ObjectPointer } from './objectLinks'
import type { SerializedFile } from './serialized'

function list<T>(o: ObjectFields, path: string, item: (p: string) => T) {
  const count = o.count(path)
  if (count > 65536) throw new RangeError('Too many entries in ' + path)
  return Array.from({ length: count }, (_, i) => item(path + '[' + i + ']'))
}

function tags(o: ObjectFields, path: string) {
  return list(o, path, (p) => ({ name: o.text(p + '.first'), value: o.text(p + '.second') }))
}

function strings(o: ObjectFields, path: string) {
  return list(o, path, (p) => o.text(p))
}

function shaderDeclaration(o: ObjectFields) {
  const root = 'm_ParsedForm.'
  const properties = list(o, root + 'm_PropInfo.m_Props', (p) => ({
    name: o.text(p + '.m_Name'),
    description: o.text(p + '.m_Description'),
    attributes: strings(o, p + '.m_Attributes'),
    type: o.int(p + '.m_Type'),
    flags: o.uint(p + '.m_Flags'),
    defaults: [0, 1, 2, 3].map((i) => o.float(p + '.m_DefValue[' + i + ']')),
    defaultTexture: o.text(p + '.m_DefTexture.m_DefaultName'),
    dimension: o.int(p + '.m_DefTexture.m_TexDim'),
  }))
  const subShaders = list(o, root + 'm_SubShaders', (p) => ({
    lod: o.int(p + '.m_LOD'),
    tags: tags(o, p + '.m_Tags.tags'),
  }))
  return {
    pathId: o.links.pathId,
    range: o.links.range,
    name: o.text(root + 'm_Name'),
    fallback: o.text(root + 'm_FallbackName'),
    properties,
    subShaders,
  }
}

export type ShaderDeclaration = ReturnType<typeof shaderDeclaration>

function shaderQueue(shader: ShaderDeclaration) {
  const queues = new Set<number>()
  for (const sub of shader.subShaders) {
    const tags = sub.tags.filter((t) => t.name.toLowerCase() === 'queue')
    if (!tags.length) {
      queues.add(2000)
      continue
    }
    if (tags.length !== 1) return null
    const match = /^(Background|Geometry|AlphaTest|Transparent|Overlay)([+-]\d+)?$/.exec(
      tags[0]!.value,
    )
    if (!match) return null
    const bases: Record<string, number> = {
      Background: 1000,
      Geometry: 2000,
      AlphaTest: 2450,
      Transparent: 3000,
      Overlay: 4000,
    }
    const value = bases[match[1]!]! + Number(match[2] ?? 0)
    if (!Number.isSafeInteger(value) || value < 0 || value > 5000) return null
    queues.add(value)
  }
  // Selecting among different subshaders requires runtime platform information.
  return queues.size === 1 ? [...queues][0]! : null
}

const textureClasses = new Set([27, 28, 84, 86, 89, 117, 152, 158, 171, 186, 187, 188, 237])

function materialPointers(o: ObjectFields, file: SerializedFile) {
  const pointers = new Map<string, ObjectPointer>()
  for (const ptr of o.links.pointers) {
    if (pointers.has(ptr.field)) throw new Error('Duplicate material pointer: ' + ptr.field)
    pointers.set(ptr.field, ptr)
  }
  return (key: string, type: 'Shader' | 'Texture') => {
    const ptr = pointers.get(key)
    if (!ptr || ptr.type !== 'PPtr<' + type + '>')
      throw new Error('Expected ' + type + ' pointer at ' + key)
    const classId = ptr.kind === 'local' ? file.objects.get(ptr.pathId)!.classId : null
    if (classId !== null && !(type === 'Shader' ? classId === 48 : textureClasses.has(classId)))
      throw new Error('Wrong ' + type + ' class at ' + key)
    return { ...ptr, classId }
  }
}

// Preserve saved entries and their order even when the current shader no longer
// declares them. Each match is local to one specific shader object.
function declarationIndex(shader: ShaderDeclaration) {
  const names = new Map<string, number | null>()
  shader.properties.forEach(({ name }, i) => names.set(name, names.has(name) ? null : i))
  return (name: string, types: readonly number[]) => {
    const index = names.get(name)
    if (index === undefined) return 'undeclared' as const
    if (index === null) return 'ambiguous' as const
    return types.includes(shader.properties[index]!.type) ? index : ('incompatible' as const)
  }
}

type PointerReader = ReturnType<typeof materialPointers>
interface ShaderBinding {
  readonly queue: number | null
  readonly find: ReturnType<typeof declarationIndex>
}

function material(
  o: ObjectFields,
  pointer: PointerReader,
  shader: ReturnType<PointerReader>,
  binding?: ShaderBinding,
) {
  function saved<T>(field: string, types: readonly number[], value: (path: string) => T) {
    return list(o, 'm_SavedProperties.' + field, (p) => {
      const name = o.text(p + '.first')
      const property = binding?.find(name, types) ?? ('unresolved' as const)
      return { name, property, value: value(p + '.second') }
    })
  }
  const customQueue = o.int('m_CustomRenderQueue')
  return {
    pathId: o.links.pathId,
    range: o.links.range,
    name: o.text('m_Name'),
    shader,
    keywords: o.text('m_ShaderKeywords'),
    lightmapFlags: o.uint('m_LightmapFlags'),
    instancing: o.flag('m_EnableInstancingVariants'),
    doubleSidedGI: o.flag('m_DoubleSidedGI'),
    customQueue,
    queue: customQueue === -1 ? (binding?.queue ?? null) : customQueue,
    tags: tags(o, 'stringTagMap'),
    disabledPasses: strings(o, 'disabledShaderPasses'),
    textures: saved('m_TexEnvs', [4], (p) => ({
      texture: pointer(p + '.m_Texture', 'Texture'),
      scaleOffset: [
        o.float(p + '.m_Scale.x'),
        o.float(p + '.m_Scale.y'),
        o.float(p + '.m_Offset.x'),
        o.float(p + '.m_Offset.y'),
      ] as const,
    })),
    floats: saved('m_Floats', [2, 3], (p) => o.float(p)),
    colors: saved(
      'm_Colors',
      [0, 1],
      (p) => [o.float(p + '.r'), o.float(p + '.g'), o.float(p + '.b'), o.float(p + '.a')] as const,
    ),
  }
}

export type UnityMaterial = ReturnType<typeof material>

/** Resolve the selected renderers' saved materials. Keep texture pointers
 * lazy, including missing targets, without loading pixels or running shaders. */
export async function readMaterialSet(
  source: ByteSource,
  file: SerializedFile,
  slots: Iterable<bigint | null>,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  assertOrigin(source, file.metadata)
  const materials = new Map<bigint, UnityMaterial>()
  const shaders = new Map<bigint, ShaderDeclaration>()
  const bindings = new Map<bigint, ShaderBinding>()
  let objects = 0
  let remaining = 32 * 1024 * 1024
  let entries = 65536
  function fields(id: bigint, classId: number) {
    const record = file.objects.get(id)
    if (record?.classId !== classId)
      throw new Error('Expected class ' + classId + ' at PathID ' + id)
    remaining -= record.range.length
    if (remaining < 0 || ++objects > 4096)
      throw new RangeError('Material inspection budget exceeded')
    return readObjectFields(source, file, id, signal)
  }
  for (const id of slots) {
    signal?.throwIfAborted()
    if (--entries < 0) throw new RangeError('Too many renderer material slots')
    if (id === null || materials.has(id)) continue
    const o = await fields(id, 21)
    const pointer = materialPointers(o, file)
    const shader = pointer('m_Shader', 'Shader')
    let binding: ShaderBinding | undefined
    if (shader.kind === 'local') {
      binding = bindings.get(shader.pathId)
      if (!binding) {
        const definition = shaderDeclaration(await fields(shader.pathId, 48))
        binding = { queue: shaderQueue(definition), find: declarationIndex(definition) }
        bindings.set(shader.pathId, binding)
        shaders.set(shader.pathId, definition)
      }
    }
    materials.set(id, material(o, pointer, shader, binding))
  }
  signal?.throwIfAborted()
  assertOrigin(source, file.metadata)
  return { materials, shaders }
}
