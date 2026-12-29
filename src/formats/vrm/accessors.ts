import { maxWindow } from '../../io/source'
import { check, record, uint, type Glb, type RecordValue } from '../glb'

export interface Accessor {
  readonly type: string
  readonly componentType: number
  readonly count: number
  readonly normalized: boolean
  /** Shared within this reader. Matrices are dense, column-major, without wire padding. */
  readonly values: Float32Array | Uint32Array | Int32Array
}

const vertex = 34962
const indexBuffer = 34963
const packed = 1
const compressed = new Set([
  'KHR_draco_mesh_compression',
  'EXT_meshopt_compression',
  'KHR_meshopt_compression',
])

function rows(value: unknown, path: string) {
  if (value === undefined) return []
  check(Array.isArray(value) && value.length <= 262144, 'Invalid or excessive table at ' + path)
  return value as unknown[]
}

// A target is optional. Determine actual usage before accepting a stride, including
// morph targets and primitives that share the same vertex accessor.
function viewRoles(root: RecordValue, accessors: unknown[]) {
  const roles = new Map<number, number>()
  const multiple = new Set<number>()
  const first = new Map<number, number>()
  let visits = 0
  function use(id: unknown, role: number) {
    if (++visits > 1_000_000) throw new Error('glTF: excessive accessor references')
    if (typeof id !== 'number') return
    const a = accessors[id]
    if (!a || typeof a !== 'object' || !('bufferView' in a) || typeof a.bufferView !== 'number')
      return
    const view = a.bufferView
    check(
      !roles.has(view) || roles.get(view) === role,
      'Conflicting uses of bufferViews[' + view + ']',
    )
    roles.set(view, role)
    if (role === vertex) {
      if (first.has(view) && first.get(view) !== id) multiple.add(view)
      else first.set(view, id)
    }
  }
  function attributes(value: unknown) {
    const mapping = record(value, 'attributes')
    for (const name in mapping) {
      if (Object.hasOwn(mapping, name)) use(mapping[name], vertex)
    }
  }
  for (const entry of rows(root.meshes, 'meshes')) {
    for (const p of rows(record(entry, 'mesh').primitives, 'primitives')) {
      const primitive = record(p, 'primitive')
      use(primitive.indices, indexBuffer)
      if (primitive.attributes !== undefined) attributes(primitive.attributes)
      for (const target of rows(primitive.targets, 'targets')) attributes(target)
    }
  }
  for (const entry of rows(root.skins, 'skins'))
    use(record(entry, 'skin').inverseBindMatrices, packed)
  for (const entry of rows(root.animations, 'animations')) {
    for (const s of rows(record(entry, 'animation').samplers, 'samplers')) {
      const sampler = record(s, 'sampler')
      use(sampler.input, packed)
      use(sampler.output, packed)
    }
  }
  return { roles, multiple }
}

function componentWidth(kind: number, path: string) {
  switch (kind) {
    case 5120:
    case 5121:
      return 1
    case 5122:
    case 5123:
      return 2
    case 5125:
    case 5126:
      return 4
    default:
      throw new Error('glTF: invalid componentType at ' + path)
  }
}

function layout(type: unknown, kind: number, path: string) {
  check(
    typeof type === 'string' && /^(SCALAR|VEC[234]|MAT[234])$/.test(type),
    'Invalid accessor type at ' + path,
  )
  const width = componentWidth(kind, path)
  const rows = type === 'SCALAR' ? 1 : Number(type.at(-1))
  const columns = type.startsWith('MAT') ? rows : 1
  const column = rows * width
  const pitch = columns === 1 ? column : Math.ceil(column / 4) * 4
  const size = columns * pitch
  // Only the last column of the final element can omit its trailing padding.
  const extent = size - pitch + column
  return { type, kind, width, rows, columns, pitch, size, extent, components: columns * rows }
}

type Layout = ReturnType<typeof layout>

function offset(row: RecordValue, path: string) {
  return row.byteOffset === undefined ? 0 : uint(row.byteOffset, path + '.byteOffset')
}

function bounds(values: Accessor['values'], a: RecordValue, path: string, info: Layout) {
  const { components, kind } = info
  const implicit = a.bufferView === undefined && a.sparse === undefined
  for (const key of ['min', 'max'] as const) {
    const limit = a[key]
    if (limit === undefined) continue
    check(Array.isArray(limit) && limit.length === components, 'Invalid ' + key + ' at ' + path)
    for (let i = 0; i < components; i++) {
      const n: unknown = limit[i]
      const where = path + '.' + key + '[' + i + ']'
      check(typeof n === 'number' && Number.isFinite(Math.fround(n)), 'Invalid bound at ' + where)
      const value = kind === 5126 ? Math.fround(n) : n
      if (kind !== 5126) {
        const bits = 8 * info.width
        const signed = kind === 5120 || kind === 5122
        const end = 2 ** (signed ? bits - 1 : bits)
        check(
          Number.isInteger(value) && value >= (signed ? -end : 0) && value < end,
          'Invalid integer bound at ' + where,
        )
      }
      if (implicit) continue
      let actual = values[i]!
      for (let j = i + components; j < values.length; j += components) {
        const v = values[j]!
        actual = key === 'min' ? Math.min(actual, v) : Math.max(actual, v)
      }
      check(actual === value, 'Incorrect bound at ' + where)
    }
  }
}

function normalize(values: Accessor['values'], kind: number) {
  const divisor = kind === 5120 ? 127 : kind === 5121 ? 255 : kind === 5122 ? 32767 : 65535
  for (let i = 0; i < values.length; i++) values[i] = Math.max(-1, values[i]! / divisor)
}

/** Read glTF 2.0 accessors in buffer zero. No external URI or BIN padding is addressable. */
export function createAccessors(glb: Glb) {
  const { root, binary } = glb
  for (const name of rows(root.extensionsRequired, 'extensionsRequired')) {
    check(typeof name === 'string', 'Invalid required extension')
    check(!compressed.has(name), 'Unsupported required compression: ' + name)
  }
  const accessors = rows(root.accessors, 'accessors')
  const views = rows(root.bufferViews, 'bufferViews')
  const buffer = record(rows(root.buffers, 'buffers')[0], 'buffers[0]')
  const length = uint(buffer.byteLength, 'buffers[0].byteLength')
  check(
    buffer.uri === undefined && length && length <= binary.length,
    'Expected an embedded BIN buffer',
  )
  const data = new DataView(binary.buffer, binary.byteOffset, length)
  const { roles, multiple } = viewRoles(root, accessors)
  const cache = new Map<number, Accessor>()
  let remaining = 2 * maxWindow

  function region(source: RecordValue, path: string, count: number, info: Layout, sparse: boolean) {
    const id = uint(source.bufferView, path + '.bufferView')
    const name = 'bufferViews[' + id + ']'
    const view = record(views[id], name)
    check(view.buffer === 0, 'Expected embedded buffer 0 at ' + name)
    const begin = offset(view, name)
    const size = uint(view.byteLength, name + '.byteLength')
    check(size && size <= length - begin, 'Out-of-bounds ' + name)
    const target = view.target
    check(
      target === undefined || target === vertex || target === indexBuffer,
      'Invalid target at ' + name,
    )
    const role = roles.get(id) ?? target
    check(target === undefined || target === role, 'Conflicting target at ' + name)
    const local = offset(source, path)
    const start = begin + local
    check(local % info.width === 0 && start % info.width === 0, 'Misaligned component at ' + path)
    // Column starts are aligned within the buffer view. The BIN start also
    // obeys component alignment, independent of the host ArrayBuffer offset.
    if (info.columns > 1) check(local % 4 === 0, 'Misaligned matrix at ' + path)
    let stride = info.size
    if (sparse) {
      check(
        view.byteStride === undefined && target === undefined,
        'Invalid sparse buffer view at ' + path,
      )
    } else {
      if (view.byteStride !== undefined) {
        stride = uint(view.byteStride, name + '.byteStride')
        check(
          role !== indexBuffer &&
            role !== packed &&
            stride >= info.size &&
            stride <= 252 &&
            stride % 4 === 0,
          'Invalid stride at ' + name,
        )
      } else check(!multiple.has(id), 'Missing stride at ' + name)
      if (role === vertex)
        check(local % 4 === 0 && stride % 4 === 0, 'Misaligned vertex at ' + path)
      if (role === indexBuffer)
        check(
          info.type === 'SCALAR' && [5121, 5123, 5125].includes(info.kind) && !source.normalized,
          'Invalid indices at ' + path,
        )
    }
    check(
      (count - 1) * stride + info.extent <= size - local,
      'Accessor exceeds ' + name + ' at ' + path,
    )
    return { start, stride }
  }

  function scalar(kind: number, at: number) {
    switch (kind) {
      case 5120:
        return data.getInt8(at)
      case 5121:
        return data.getUint8(at)
      case 5122:
        return data.getInt16(at, true)
      case 5123:
        return data.getUint16(at, true)
      case 5125:
        return data.getUint32(at, true)
      default: {
        const n = data.getFloat32(at, true)
        if (!Number.isFinite(n))
          throw new Error('glTF: non-finite float at byte ' + (glb.binaryOffset + at))
        return n
      }
    }
  }
  function replacements(raw: unknown, path: string, count: number, info: Layout) {
    const sparse = record(raw, path)
    const n = uint(sparse.count, path + '.count')
    check(n > 0 && n <= count, 'Invalid sparse count at ' + path)
    const indices = record(sparse.indices, path + '.indices')
    const kind = uint(indices.componentType, path + '.indices.componentType')
    check(kind === 5121 || kind === 5123 || kind === 5125, 'Invalid sparse index type at ' + path)
    const ix = region(indices, path + '.indices', n, layout('SCALAR', kind, path), true)
    const values = region(record(sparse.values, path + '.values'), path + '.values', n, info, true)
    const at = (i: number) => scalar(kind, ix.start + i * ix.stride)
    let last = -1
    for (let i = 0; i < n; i++) {
      const id = at(i)
      if (id <= last || id >= count)
        throw new Error('glTF: invalid sparse index at ' + path + '.indices[' + i + ']')
      last = id
    }
    return { n, at, values }
  }

  function read(index: unknown): Accessor {
    const id = uint(index, 'accessor index')
    const hit = cache.get(id)
    if (hit) return hit
    const path = 'accessors[' + id + ']'
    const a = record(accessors[id], path)
    const count = uint(a.count, path + '.count')
    check(count > 0, 'Empty accessor at ' + path)
    const componentType = uint(a.componentType, path + '.componentType')
    const info = layout(a.type, componentType, path)
    const normalized = a.normalized === undefined ? false : a.normalized
    check(
      typeof normalized === 'boolean' && (!normalized || info.width < 4),
      'Invalid normalized flag at ' + path,
    )
    const entries = count * info.components
    const bytes = entries * 4
    check(
      bytes <= maxWindow && bytes <= remaining && cache.size < 65536,
      'Accessor memory budget exceeded at ' + path,
    )
    check(
      a.bufferView !== undefined || a.byteOffset === undefined,
      'Offset without bufferView at ' + path,
    )
    const base = a.bufferView === undefined ? null : region(a, path, count, info, false)
    const sparse =
      a.sparse === undefined ? null : replacements(a.sparse, path + '.sparse', count, info)
    const ArrayType =
      normalized || componentType === 5126
        ? Float32Array
        : componentType === 5120 || componentType === 5122
          ? Int32Array
          : Uint32Array
    const values = new ArrayType(entries)
    function copy(from: number, index: number) {
      let dest = index * info.components
      for (let c = 0; c < info.columns; c++) {
        let at = from + c * info.pitch
        for (let r = 0; r < info.rows; r++, at += info.width)
          values[dest++] = scalar(componentType, at)
      }
    }
    if (base) for (let i = 0; i < count; i++) copy(base.start + i * base.stride, i)
    if (sparse)
      for (let i = 0; i < sparse.n; i++)
        copy(sparse.values.start + i * sparse.values.stride, sparse.at(i))
    // Bounds describe stored components after sparse replacement and before normalization.
    bounds(values, a, path, info)
    if (normalized) normalize(values, componentType)
    const result = Object.freeze({ type: info.type, componentType, count, normalized, values })
    cache.set(id, result)
    remaining -= bytes
    return result
  }
  return { read }
}
