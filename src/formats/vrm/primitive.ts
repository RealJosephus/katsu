import { check, record, table, uint, type RecordValue } from '../glb'
import type { Accessor } from './accessors'

type Read = (index: unknown) => Accessor

export function floats(read: Read, index: unknown, type: string, label: string, count?: number) {
  const accessor = read(index)
  check(
    accessor.type === type &&
      accessor.componentType === 5126 &&
      accessor.values instanceof Float32Array &&
      (count === undefined || count === accessor.count),
    'Invalid ' + label + ' accessor ' + index,
  )
  return accessor.values
}

function unsigned(accessor: Accessor) {
  return accessor.componentType === 5121 || accessor.componentType === 5123
}

function triangles(read: Read, source: RecordValue, count: number, budget: number) {
  const mode = source.mode === undefined ? 4 : uint(source.mode, 'mode')
  check(mode === 4 || mode === 5 || mode === 6, 'Expected triangle topology, found mode ' + mode)
  let indices: Uint32Array | undefined
  if (source.indices !== undefined) {
    const index = read(source.indices)
    check(
      index.type === 'SCALAR' &&
        index.values instanceof Uint32Array &&
        (unsigned(index) || index.componentType === 5125),
      'Invalid triangle index accessor',
    )
    indices = index.values
    const restart =
      index.componentType === 5121 ? 255 : index.componentType === 5123 ? 65535 : 0xffffffff
    for (const id of indices) check(id < count && id !== restart, 'Invalid vertex index ' + id)
  }
  const length = indices?.length ?? count
  check(length >= 3 && (mode !== 4 || length % 3 === 0), 'Incomplete triangles')
  const size = mode === 4 ? length : (length - 2) * 3
  check(size * 4 <= budget, 'Index inspection budget exceeded')
  if (indices && mode === 4) return indices
  const result = new Uint32Array(size)
  function vertex(i: number) {
    return indices ? indices[i]! : i
  }
  for (let i = 0; i < size; i += 3) {
    const start = mode === 4 ? i : i / 3
    const reverse = mode === 5 && start % 2 !== 0
    result[i] = mode === 6 ? vertex(0) : vertex(reverse ? start + 1 : start)
    result[i + 1] = vertex(reverse ? start : start + 1)
    result[i + 2] = vertex(start + 2)
  }
  return result
}

function influences(read: Read, attributes: RecordValue, count: number, boneCount: number | null) {
  if (boneCount === null) {
    const weights = new Float32Array(count * 4)
    for (let i = 0; i < weights.length; i += 4) weights[i] = 1
    return { joints: new Int32Array(count * 4), weights, slots: [0] }
  }
  for (const key of Object.keys(attributes)) {
    if (/^(JOINTS|WEIGHTS)_/.test(key))
      check(key === 'JOINTS_0' || key === 'WEIGHTS_0', 'Unsupported extra joint set ' + key)
  }
  const j = read(attributes.JOINTS_0)
  const w = read(attributes.WEIGHTS_0)
  check(j.type === 'VEC4' && unsigned(j) && !j.normalized && j.count === count, 'Invalid JOINTS_0')
  check(
    w.type === 'VEC4' &&
      w.count === count &&
      w.values instanceof Float32Array &&
      (w.componentType === 5126 || (unsigned(w) && w.normalized)),
    'Invalid WEIGHTS_0',
  )
  const weights = w.values
  const joints = new Int32Array(j.values)
  const slots = new Set<number>()
  for (let i = 0; i < weights.length; i += 4) {
    let sum = 0
    let used = 0
    for (let k = i; k < i + 4; k++) {
      const slot = joints[k]!,
        weight = weights[k]!
      check(slot < boneCount, 'Joint index out of range at vertex ' + i / 4)
      check(weight >= 0, 'Negative VRM weight at vertex ' + i / 4)
      if (!weight) continue
      for (let p = i; p < k; p++)
        check(!weights[p] || joints[p] !== slot, 'Duplicate joint at vertex ' + i / 4)
      slots.add(slot)
      used++
      sum += weight
    }
    check(used && Math.abs(sum - 1) <= 2e-7 * used, 'Invalid weight sum at vertex ' + i / 4)
  }
  return { joints, weights, slots: [...slots].sort((a, b) => a - b) }
}

export function targetCount(source: RecordValue) {
  return source.targets === undefined ? 0 : table(source.targets, 'targets').length
}

/** Decode the geometric attributes only. Material evaluation consumes the original file. */
export function readPrimitive(
  read: Read,
  source: RecordValue,
  names: readonly string[],
  bones: number | null,
  remaining: { vertices: number; indices: number; morphs: number },
) {
  const attributes = record(source.attributes, 'attributes')
  const positions = floats(read, attributes.POSITION, 'VEC3', 'POSITION')
  const vertexCount = positions.length / 3
  remaining.vertices -= vertexCount
  remaining.morphs -= names.length * vertexCount
  check(
    remaining.vertices >= 0 && remaining.morphs >= 0,
    'Vertex or morph inspection budget exceeded',
  )
  check(attributes.NORMAL !== undefined, 'This view requires explicit vertex normals')
  const normals = floats(read, attributes.NORMAL, 'VEC3', 'NORMAL', vertexCount)
  const indices = triangles(read, source, vertexCount, remaining.indices)
  remaining.indices -= indices.byteLength
  const { slots, joints, weights } = influences(read, attributes, vertexCount, bones)
  const targets = source.targets === undefined ? [] : table(source.targets, 'targets')
  check(targets.length === names.length, 'Inconsistent morph target counts in mesh')
  const channels = targets.map((target, i) => {
    const { POSITION, NORMAL } = target
    check(
      POSITION !== undefined || NORMAL !== undefined || target.TANGENT !== undefined,
      'Missing geometric delta at target ' + i,
    )
    if (target.TANGENT !== undefined)
      floats(read, target.TANGENT, 'VEC3', 'target TANGENT', vertexCount)
    return {
      name: names[i]!,
      ...(POSITION !== undefined && {
        positions: floats(read, POSITION, 'VEC3', 'target POSITION', vertexCount),
      }),
      ...(NORMAL !== undefined && {
        normals: floats(read, NORMAL, 'VEC3', 'target NORMAL', vertexCount),
      }),
    }
  })
  return {
    slots,
    geometry: {
      positions,
      normals,
      joints,
      weights,
      indices,
      vertexCount,
      blendShapes: { channels },
      submeshes: [{ firstIndex: 0, indexCount: indices.length }],
    },
  }
}
