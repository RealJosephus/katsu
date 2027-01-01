import type { ByteSource } from '../io/source'
import type { ObjectFields } from './objectFields'
import { readPrefabBehaviours, type ScriptReference } from './prefabScripts'
import type { PrefabHierarchy } from './rig'
import type { SerializedFile } from './serialized'

// Keep the two source layouts separate. An absent array is different from a
// serialized empty array, and legacy option flags are still part of the file.
const clothes = {
  rendNormal01: 'renderers',
  rendNormal02: 'renderers',
  useColorN01: 'flag',
  useColorN02: 'flag',
  useColorN03: 'flag',
  rendAlpha01: 'renderers',
  rendAlpha02: 'renderers',
  useColorA01: 'flag',
  useColorA02: 'flag',
  useColorA03: 'flag',
  rendAccessory: 'renderer',
  rendEmblem01: 'renderer',
  rendEmblem02: 'renderer',
  defMainColor01: 'color',
  defMainColor02: 'color',
  defMainColor03: 'color',
  defAccessoryColor: 'color',
  objOpt01: 'objects',
  objOpt02: 'objects',
  initialize: 'int',
  setcolor: 'int',
} as const
const options = { ...clothes, useOpt01: 'flag', useOpt02: 'flag' } as const
const sleeves = {
  ...clothes,
  rendNormal03: 'renderers',
  exRendEmblem01: 'renderers',
  exRendEmblem02: 'renderers',
  objSleeves01: 'objects',
  objSleeves02: 'objects',
  objSleeves03: 'objects',
} as const
const accessory = {
  rendNormal: 'renderers',
  useColor01: 'flag',
  defColor01: 'color',
  useColor02: 'flag',
  defColor02: 'color',
  useColor03: 'flag',
  defColor03: 'color',
  rendAlpha: 'renderers',
  defColor04: 'color',
  rendHair: 'renderers',
  initialize: 'int',
  setcolor: 'int',
} as const
const outline = { ...accessory, noOutline: 'flag' } as const
const hair = {
  rendHair: 'renderers',
  rendAccessory: 'renderers',
  trfLength: 'transforms',
  baseLength: 'floats',
  addLength: 'float',
  lengthRate: 'float',
  acsDefColor: 'colors',
  initialize: 'int',
  setcolor: 'int',
} as const
const implant = { trfSrc: 'transform', trfDst: 'transform' } as const

function readers(
  data: ObjectFields,
  targets: Record<'Renderer' | 'GameObject' | 'Transform', ReadonlySet<bigint>>,
) {
  const pointers = new Map(data.links.pointers.map((p) => [p.field, p]))
  if (pointers.size !== data.links.pointers.length)
    throw new Error('Duplicate controller pointer at ' + data.links.pathId)
  function pointer(key: string, type: keyof typeof targets) {
    const p = pointers.get(key)
    if (p?.type === 'PPtr<$' + type + '>' && p.fileId === 0) {
      if (p.kind === 'null') return null
      if (p.kind === 'local' && targets[type].has(p.pathId)) return p.pathId
    }
    throw new Error('Invalid prefab ' + type + ' at ' + data.links.pathId + ' (' + key + ')')
  }
  function vector(key: string, type: keyof typeof targets) {
    return Array.from({ length: data.count(key, 'PPtr<$' + type + '>') }, (_, i) =>
      pointer(key + '[' + i + ']', type),
    )
  }
  function color(key: string) {
    return [
      data.float(key + '.r'),
      data.float(key + '.g'),
      data.float(key + '.b'),
      data.float(key + '.a'),
    ] as const
  }
  return {
    flag: (k: string) => data.flag(k, 'UInt8'),
    int: data.int,
    float: data.float,
    floats: (k: string) => Array.from(data.floats(k)),
    color,
    colors: (k: string) =>
      Array.from({ length: data.count(k, 'ColorRGBA') }, (_, i) => color(k + '[' + i + ']')),
    renderer: (k: string) => pointer(k, 'Renderer'),
    transform: (k: string) => pointer(k, 'Transform'),
    renderers: (k: string) => vector(k, 'Renderer'),
    objects: (k: string) => vector(k, 'GameObject'),
    transforms: (k: string) => vector(k, 'Transform'),
  }
}

type Readers = ReturnType<typeof readers>
type Layout = Record<string, keyof Readers>

function matches(keys: ReadonlyMap<string, string>, layout: Layout) {
  const expected = Object.entries(layout)
  if (keys.size !== expected.length + 4 || expected.some(([name]) => !keys.has(name))) return false
  for (const [name, type] of expected) {
    if (type === 'color' && keys.get(name) !== 'ColorRGBA')
      throw new Error('Expected ColorRGBA at ' + name)
    if (
      ['colors', 'floats', 'renderers', 'objects', 'transforms'].includes(type) &&
      keys.get(name) !== 'vector'
    )
      throw new Error('Expected a vector at ' + name)
  }
  return true
}

function project<T extends Layout>(layout: T, read: Readers) {
  return Object.fromEntries(
    Object.entries(layout).map(([key, type]) => [key, read[type](key)]),
  ) as {
    readonly [K in keyof T]: ReturnType<Readers[T[K]]>
  }
}

/** Resolve through the selected prefab only. A pointer to another export
 * is not a valid binding, even when it points to the right Unity class. */
export function readWardrobeControllers(
  source: ByteSource,
  file: SerializedFile,
  hierarchy: PrefabHierarchy,
  signal?: AbortSignal,
) {
  const targets = {
    GameObject: new Set<bigint>(),
    Transform: new Set<bigint>(),
    Renderer: new Set<bigint>(),
  }
  for (const node of hierarchy.nodes.values()) {
    targets.GameObject.add(node.gameObjectId)
    targets.Transform.add(node.id)
    for (const c of node.components)
      if (c?.classId === 23 || c?.classId === 137 || c?.classId === 120)
        targets.Renderer.add(c.pathId)
  }
  function decode(script: ScriptReference, data: ObjectFields, keys: ReadonlyMap<string, string>) {
    if (script.kind !== 'local') return { kind: 'unresolved' } as const
    const { assembly, namespace, className } = script
    const core = assembly === 'Assembly-CSharp.dll' && namespace === ''
    const plugin =
      assembly === 'ModBoneImplantor.dll' &&
      namespace === 'ModBoneImplantor' &&
      className === 'BoneImplantProcess'
    const unsupported = { kind: 'unsupported' } as const
    if (!core && !plugin) return { kind: 'opaque' } as const
    const read = readers(data, targets)
    if (plugin)
      return matches(keys, implant)
        ? ({ kind: 'implant', fields: project(implant, read) } as const)
        : unsupported
    switch (className) {
      case 'ChaClothesComponent':
        if (matches(keys, options))
          return { kind: 'clothes', layout: 'options', fields: project(options, read) } as const
        if (matches(keys, sleeves))
          return { kind: 'clothes', layout: 'sleeves', fields: project(sleeves, read) } as const
        return unsupported
      case 'ChaAccessoryComponent':
        if (matches(keys, accessory))
          return { kind: 'accessory', layout: 'basic', fields: project(accessory, read) } as const
        if (matches(keys, outline))
          return { kind: 'accessory', layout: 'outline', fields: project(outline, read) } as const
        return unsupported
      case 'ChaCustomHairComponent':
        return matches(keys, hair)
          ? ({ kind: 'hair', fields: project(hair, read) } as const)
          : unsupported
      default:
        return { kind: 'opaque' } as const
    }
  }
  return readPrefabBehaviours(source, file, hierarchy, decode, signal)
}

export type WardrobeBehaviour = Awaited<ReturnType<typeof readWardrobeControllers>>[number]
