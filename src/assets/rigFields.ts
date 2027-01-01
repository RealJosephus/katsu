import { assertOrigin, type ByteSource } from '../io/source'
import type { MeshBounds } from './mesh'
import { objectLayout, type FieldLayout } from './objectLinksLayout'
import { locateObject, type SerializedFile } from './serialized'

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const maxEntries = 65536
const classes = {
  GameObject: 1,
  Transform: 4,
  MeshRenderer: 23,
  MeshFilter: 33,
  SkinnedMeshRenderer: 137,
}
const targets = { GameObject: 1, Transform: 4, Material: 21, Mesh: 43, Component: null }

interface Section {
  readonly layout: FieldLayout
  readonly start: number
}

type SkinBox =
  | { readonly box: MeshBounds; readonly reason: null }
  | { readonly box: null; readonly reason: 'nan' | 'negative'; readonly bits: readonly number[] }

export type SavedSkinBounds = SkinBox & {
  readonly dirty: boolean
  readonly updateWhenOffscreen: boolean
}

/** The supported component trees contain fixed fields, strings and flat vectors. */
function fields(
  root: FieldLayout,
  data: Uint8Array,
  base: number,
  file: SerializedFile,
  id: bigint,
) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const little = file.littleEndian
  const offsets = new Map<string, Section>()
  let cursor = 0

  function fail(field: string, reason: string): never {
    const start = offsets.get(field)?.start ?? cursor
    throw new Error(
      'Rig PathID ' + id + ' at byte ' + (base + start) + ' (' + field + '): ' + reason,
    )
  }
  function advance(length: number, field: string) {
    if (length < 0 || length > data.length - cursor) fail(field, 'Invalid field length')
    cursor += length
  }
  function align(layout: FieldLayout) {
    if (layout.aligned) advance((4 - ((base + cursor) % 4)) % 4, layout.node.name)
  }
  // Compute fixed wire sizes, excluding external alignment. A nested aligned
  // field may add padding not counted by its enclosing class's byteSize.
  function width(layout: FieldLayout): number {
    if (layout.node.byteSize < 0 || layout.children.some((c) => c.aligned || width(c) < 0))
      return -1
    return layout.node.byteSize
  }
  for (const layout of root.children) {
    const { name, type } = layout.node
    if (offsets.has(name)) fail(name, 'Duplicate field')
    offsets.set(name, { layout, start: cursor })
    if (type === 'vector' || type === 'string') {
      const array = layout.children[0]
      if (
        !array ||
        layout.children.length !== 1 ||
        array.node.type !== 'Array' ||
        layout.node.byteSize !== -1
      )
        fail(name, 'Invalid array layout')
      const stride = width(array.children[1]!)
      if (stride <= 0) fail(name, 'Unsupported array element layout')
      advance(4, name)
      const n = view.getInt32(cursor - 4, little)
      if (n < 0 || n > maxEntries) fail(name, 'Invalid or excessive array size')
      advance(n * stride, name)
      align(array)
    } else {
      const size = width(layout)
      if (size < 0) fail(name, 'Unsupported component field layout')
      advance(size, name)
    }
    align(layout)
  }
  align(root)
  if (cursor !== data.length) fail(root.node.name, 'Unexpected trailing data')

  function section(field: string, type: string) {
    const entry = offsets.get(field)
    if (!entry || entry.layout.node.type !== type) fail(field, 'Expected ' + type)
    return entry
  }
  function vector(field: string, type: string) {
    const { start, layout } = section(field, 'vector')
    const element = layout.children[0]!.children[1]!
    if (element.node.type !== type) fail(field, 'Expected a vector of ' + type)
    return { element, count: view.getInt32(start, little), start: start + 4 }
  }
  function pointer(at: number, field: string, type: keyof typeof targets) {
    const index = view.getInt32(at, little)
    const target = view.getBigInt64(at + 4, little)
    if (index !== 0) fail(field, 'Expected a local pointer, got file index ' + index)
    if (target === 0n) return null
    const object = file.objects.get(target)
    if (!object) fail(field, 'Missing ' + type + ' PathID ' + target)
    if (targets[type] !== null && object.classId !== targets[type])
      fail(field, 'Expected ' + type + ' at PathID ' + target)
    locateObject(file, target)
    return target
  }
  function float(at: number, field: string) {
    const value = view.getFloat32(at, little)
    if (!Number.isFinite(value)) fail(field, 'Non-finite value')
    return value
  }
  function flag(field: string) {
    const { start } = section(field, 'bool')
    const n = view.getUint8(start)
    if (n > 1) fail(field, 'Invalid flag')
    return n === 1
  }
  function rendererBox(): SkinBox {
    const field = 'm_AABB'
    const { layout, start } = section(field, 'AABB')
    if (
      layout.node.byteSize !== 24 ||
      layout.children.length !== 2 ||
      layout.children.some(
        (v, i) =>
          v.node.type !== 'Vector3f' ||
          v.node.name !== (i === 0 ? 'm_Center' : 'm_Extent') ||
          v.children.length !== 3 ||
          v.children.some(({ node }, j) => node.type !== 'float' || node.name !== 'xyz'[j]),
      )
    )
      fail(field, 'Invalid renderer bounds layout')
    const values = Array.from({ length: 6 }, (_, i) => view.getFloat32(start + 4 * i, little))
    // Both encodings occur on populated skins. Preserve the file values
    // for diagnostics without exposing an invalid volume to the renderer.
    function unusable(reason: 'nan' | 'negative'): SkinBox {
      const bits = Array.from({ length: 6 }, (_, i) => view.getUint32(start + 4 * i, little))
      return { box: null, reason, bits: Object.freeze(bits) }
    }
    if (values.every(Number.isNaN)) return unusable('nan')
    if (!values.every(Number.isFinite)) fail(field, 'Invalid renderer bounds')
    if (values.slice(3).some((n) => n < 0)) return unusable('negative')
    const vector = (i: number) =>
      Object.freeze([values[i]!, values[i + 1]!, values[i + 2]!] as const)
    return { box: Object.freeze({ center: vector(0), extent: vector(3) }), reason: null }
  }
  return {
    flag,
    shadows() {
      if (!offsets.has('m_CastShadows') && !offsets.has('m_ReceiveShadows')) return null
      const casting = view.getUint8(section('m_CastShadows', 'UInt8').start)
      const receive = view.getUint8(section('m_ReceiveShadows', 'UInt8').start)
      if (casting > 3) fail('m_CastShadows', 'Invalid shadow casting mode')
      if (receive > 1) fail('m_ReceiveShadows', 'Invalid receive shadows flag')
      return Object.freeze({ casting, receive: receive === 1 })
    },
    savedBounds(): SavedSkinBounds | null {
      if (
        !offsets.has('m_AABB') &&
        !offsets.has('m_DirtyAABB') &&
        !offsets.has('m_UpdateWhenOffscreen')
      )
        return null
      return Object.freeze({
        ...rendererBox(),
        dirty: flag('m_DirtyAABB'),
        updateWhenOffscreen: flag('m_UpdateWhenOffscreen'),
      })
    },
    layer() {
      const layer = view.getUint32(section('m_Layer', 'unsigned int').start, little)
      if (layer > 31) fail('m_Layer', 'Invalid layer')
      return layer
    },
    has(field: string) {
      return offsets.has(field)
    },
    pointer(field: string, type: keyof typeof targets) {
      return pointer(section(field, 'PPtr<' + type + '>').start, field, type)
    },
    materialLinks() {
      const { count, start, element } = vector('m_Materials', 'PPtr<Material>')
      if (element.node.byteSize !== 12) fail('m_Materials', 'Invalid material pointer')
      return Object.freeze(
        Array.from({ length: count }, (_, i) => {
          const field = 'm_Materials[' + i + ']'
          const at = start + i * 12
          const fileId = view.getInt32(at, little)
          if (fileId === 0) return pointer(at, field, 'Material')
          const pathId = view.getBigInt64(at + 4, little)
          const external = file.externals[fileId - 1]
          if (!external || pathId === 0n) fail(field, 'Invalid external material reference')
          return Object.freeze({ fileId, pathId, external })
        }),
      )
    },
    pointers(field: string, type: keyof typeof targets) {
      const pair = type === 'Component'
      const { count, start, element } = vector(field, pair ? 'ComponentPair' : 'PPtr<' + type + '>')
      if (pair) {
        const child = element.children[0]
        if (
          element.children.length !== 1 ||
          child?.node.name !== 'component' ||
          child.node.type !== 'PPtr<Component>' ||
          element.node.byteSize !== 12
        )
          fail(field, 'Invalid component pair')
      }
      return Object.freeze(
        Array.from({ length: count }, (_, i) =>
          pointer(start + 12 * i, field + '[' + i + ']', type),
        ),
      )
    },
    name() {
      const { start } = section('m_Name', 'string')
      const length = view.getInt32(start, little)
      try {
        return utf8.decode(data.subarray(start + 4, start + 4 + length))
      } catch {
        return fail('m_Name', 'Invalid UTF-8')
      }
    },
    tuple(field: string, type: 'Vector3f' | 'Quaternionf') {
      const { layout, start } = section(field, type)
      const names = type === 'Quaternionf' ? 'xyzw' : 'xyz'
      if (
        layout.children.length !== names.length ||
        layout.children.some(({ node }, i) => node.name !== names[i] || node.type !== 'float')
      )
        fail(field, 'Invalid ' + type + ' layout')
      return Object.freeze(layout.children.map((_, i) => float(start + i * 4, field)))
    },
    weights() {
      const field = 'm_BlendShapeWeights'
      const { count, start } = vector(field, 'float')
      const result = new Float32Array(count)
      for (let i = 0; i < count; i++) result[i] = float(start + i * 4, field)
      return result
    },
  }
}

export function rigFields(source: ByteSource, file: SerializedFile) {
  const layouts = new Map<number, FieldLayout>()
  return async (id: bigint, type: keyof typeof classes, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    const range = locateObject(file, id)
    assertOrigin(source, range)
    const object = file.objects.get(id)!
    if (object.classId !== classes[type]) throw new Error('Expected ' + type + ' at PathID ' + id)
    const definition = file.types[object.typeIndex]
    if (!definition?.nodes || definition.classId !== object.classId)
      throw new Error('Missing ' + type + ' type tree at PathID ' + id)
    assertOrigin(source, definition.range)
    let layout = layouts.get(object.typeIndex)
    if (!layout) {
      layout = objectLayout(definition.nodes, definition.range.offset, id)
      if (layout.node.type !== type)
        throw new Error('Invalid ' + type + ' type tree at PathID ' + id)
      layouts.set(object.typeIndex, layout)
    }
    if (range.length > 4 * 1024 * 1024)
      throw new Error('Excessive ' + type + ' size at PathID ' + id)
    const bytes = await source.read(range.offset, range.length, signal)
    signal?.throwIfAborted()
    assertOrigin(source, range)
    if (bytes.length !== range.length) throw new Error('Incomplete rig object at PathID ' + id)
    return fields(layout, bytes, range.offset, file, id)
  }
}
