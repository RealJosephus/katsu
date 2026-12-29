import { expect, test } from 'vitest'
import { packGlb, parseGlb, type RecordValue } from '../../../src/formats/glb'
import { createAccessors } from '../../../src/formats/vrm/accessors'
import { maxWindow } from '../../../src/io/source'

function glb(
  binary: Uint8Array,
  accessors: RecordValue[],
  bufferViews: RecordValue[] = [{ buffer: 0, byteLength: binary.length }],
  extra: RecordValue = {},
) {
  const json = JSON.stringify({
    asset: { version: '2.0' },
    buffers: [{ byteLength: binary.length }],
    bufferViews,
    accessors,
    ...extra,
  })
  const raw = packGlb(json, binary)
  // Actual file offsets are independent of the host ArrayBuffer's alignment.
  const unaligned = new Uint8Array(raw.length + 3)
  unaligned.set(raw, 3)
  return parseGlb(unaligned.subarray(3))
}

const scalar = { type: 'SCALAR', componentType: 5126, count: 1, bufferView: 0 }
const read = (binary: Uint8Array, a: RecordValue, view: RecordValue = {}) =>
  createAccessors(
    glb(binary, [{ ...scalar, ...a }], [{ buffer: 0, byteLength: binary.length, ...view }]),
  ).read(0)

test('non-normalized integer reads preserve signed values and all 32 unsigned bits', () => {
  const bytes = Buffer.alloc(24)
  bytes.writeInt8(-127, 0)
  bytes.writeUInt8(255, 1)
  bytes.writeInt16LE(-32768, 2)
  bytes.writeUInt16LE(65535, 4)
  bytes.writeUInt32LE(0x80000001, 8)
  bytes.writeUInt32LE(0xffffffff, 12)
  bytes.writeFloatLE(-0, 16)
  bytes.writeFloatLE(1.2, 20)
  const reader = createAccessors(
    glb(bytes, [
      { ...scalar, componentType: 5120 },
      { ...scalar, componentType: 5121, byteOffset: 1 },
      { ...scalar, componentType: 5122, byteOffset: 2 },
      { ...scalar, componentType: 5123, byteOffset: 4 },
      { ...scalar, componentType: 5125, byteOffset: 8, count: 2 },
      { ...scalar, byteOffset: 16, count: 2, min: [0], max: [1.2] },
    ]),
  )
  expect(reader.read(0).values).toEqual(Int32Array.of(-127))
  expect(reader.read(1).values).toEqual(Uint32Array.of(255))
  expect(reader.read(2).values).toEqual(Int32Array.of(-32768))
  expect(reader.read(3).values).toEqual(Uint32Array.of(65535))
  expect(reader.read(4).values).toEqual(Uint32Array.of(0x80000001, 0xffffffff))
  expect(reader.read(5).values).toEqual(Float32Array.of(-0, 1.2))
  expect(reader.read(4)).toBe(reader.read(4))
})

test.each([
  [5120, [-128, -127, -32, 127], [-1, -1, -32 / 127, 1]],
  [5121, [0, 1, 128, 255], [0, 1 / 255, 128 / 255, 1]],
  [5122, [-32768, -32767, 16384, 32767], [-1, -1, 16384 / 32767, 1]],
  [5123, [0, 15, 32768, 65535], [0, 15 / 65535, 32768 / 65535, 1]],
] as const)(
  'component type %i uses glTF normalization after integer bounds',
  (componentType, ints, expected) => {
    const width = componentType < 5122 ? 1 : 2
    const bytes = Buffer.alloc(4 * width)
    ints.forEach((v, i) => bytes.writeUIntLE(v & (width === 1 ? 255 : 65535), i * width, width))
    const a = read(bytes, {
      componentType,
      count: 4,
      normalized: true,
      min: [ints[0]],
      max: [ints[3]],
    })
    expect(a.normalized).toBe(true)
    expect(a.values).toEqual(new Float32Array(expected))
  },
)

test('interleaved attributes honor both offsets and need no final stride padding', () => {
  const b = Buffer.alloc(27, 0xfc)
  for (let i = 0; i < 3; i++) {
    const at = 4 + 8 * i
    b.writeUInt16LE(i, at)
    b.writeUInt16LE(1000 + i, at + 2)
    b.set([i, 10 + i, 20 + i], at + 4)
  }
  const attrs = [
    { ...scalar, componentType: 5123, type: 'VEC2', count: 3 },
    { ...scalar, componentType: 5121, type: 'VEC3', count: 3, byteOffset: 4 },
  ]
  const views = [{ buffer: 0, byteOffset: 4, byteLength: 23, byteStride: 8 }]
  const source = glb(b, attrs, views, {
    meshes: [{ primitives: [{ attributes: { _UV: 0, _COLOR: 1 } }] }],
  })
  const reader = createAccessors(source)
  expect([...reader.read(0).values]).toEqual([0, 1000, 1, 1001, 2, 1002])
  expect([...reader.read(1).values]).toEqual([0, 10, 20, 1, 11, 21, 2, 12, 22])
  expect(source.binary.slice(0, b.length)).toEqual(new Uint8Array(b))
})

test.each([
  ['MAT2', 5120, 2, 1],
  ['MAT3', 5121, 3, 1],
  ['MAT3', 5123, 3, 2],
  ['MAT4', 5126, 4, 4],
] as const)(
  'dense column-major %s (%i) discards internal padding and accepts a short final column tail',
  (type, componentType, n, width) => {
    const pitch = Math.ceil((width * n) / 4) * 4
    const size = (n * 2 - 1) * pitch + n * width
    const bytes = Buffer.alloc(size, 0xaa)
    const expected = []
    for (let c = 0; c < 2 * n; c++) {
      for (let r = 0; r < n; r++) {
        const v = c * n + r,
          at = c * pitch + r * width
        if (width === 4) bytes.writeFloatLE(v, at)
        else bytes.writeUIntLE(v, at, width)
        expected.push(v)
      }
    }
    const a = { type, componentType, count: 2 }
    expect([...read(bytes, a).values]).toEqual(expected)
    expect(() => read(bytes.subarray(0, -1), a)).toThrow(/exceeds/)
  },
)

test('matrix columns align within a view even when the absolute byte offset looks aligned', () => {
  const bytes = Buffer.from([0xaa, 1, 2, 0, 0, 3, 4, 0, 0, 0])
  const a = { type: 'MAT2', componentType: 5121 }
  const matrix = read(bytes, a, { byteOffset: 1, byteLength: 6 })
  expect([...matrix.values]).toEqual([1, 2, 3, 4])
  expect(() => read(bytes, { ...a, byteOffset: 1 }, { byteOffset: 3, byteLength: 7 })).toThrow(
    /Misaligned matrix/,
  )
})

test.each([5121, 5123, 5125])(
  'sparse index component %i replaces complete vectors on an implicit zero base',
  (componentType) => {
    const width = componentType === 5121 ? 1 : componentType === 5123 ? 2 : 4
    const b = Buffer.alloc(44)
    b.writeUIntLE(1, width, width)
    b.writeUIntLE(3, 2 * width, width)
    for (let i = 0; i < 6; i++) b.writeFloatLE(i - 2, 20 + 4 * i)
    const a = {
      type: 'VEC3',
      componentType: 5126,
      count: 4,
      min: [-2, -1, 0],
      max: [1, 2, 3],
      sparse: {
        count: 2,
        indices: { bufferView: 0, byteOffset: width, componentType },
        values: { bufferView: 1, byteOffset: 4 },
      },
    }
    const reader = createAccessors(
      glb(
        b,
        [a],
        [
          { buffer: 0, byteLength: 16 },
          { buffer: 0, byteOffset: 16, byteLength: 28 },
        ],
      ),
    )
    expect(reader.read(0).values).toEqual(Float32Array.of(0, 0, 0, -2, -1, 0, 0, 0, 0, 1, 2, 3))
  },
)

test('a sparse overlay neither mutates shared interleaved data nor normalizes twice', () => {
  const bytes = Uint8Array.of(0, 1, 9, 9, 10, 11, 9, 9, 20, 21, 9, 9, 0, 2, 128, 127, 251, 50)
  const base = { type: 'VEC2', count: 3, componentType: 5120, bufferView: 0 }
  const a = {
    ...base,
    normalized: true,
    min: [-128, 11],
    max: [10, 127],
    sparse: {
      count: 2,
      indices: { bufferView: 1, componentType: 5121 },
      values: { bufferView: 2 },
    },
  }
  const views = [
    { buffer: 0, byteLength: 12, byteStride: 4 },
    { buffer: 0, byteOffset: 12, byteLength: 2 },
    { buffer: 0, byteOffset: 14, byteLength: 4 },
  ]
  const source = glb(bytes, [a, base], views)
  const reader = createAccessors(source)
  expect(reader.read(0).values).toEqual(
    Float32Array.of(-1, 1, 10 / 127, 11 / 127, -5 / 127, 50 / 127),
  )
  expect(reader.read(1).values).toEqual(Int32Array.of(0, 1, 10, 11, 20, 21))
  expect(source.binary.slice(0, bytes.length)).toEqual(bytes)
})

test('rejects invalid indices, accessor declarations, view bounds and inconsistent strides', () => {
  const bytes = Buffer.alloc(20)
  const reader = createAccessors(glb(bytes, [scalar]))
  for (const index of [undefined, null, false, '0', -1, 1, 1.25, 2 ** 32, NaN])
    expect(() => reader.read(index)).toThrow()
  const malformed: [RecordValue, RecordValue, RegExp][] = [
    [{ type: 'VEC5' }, {}, /type/],
    [{ componentType: 5124 }, {}, /componentType/],
    [{ normalized: 1 }, {}, /normalized/],
    [{ normalized: true }, {}, /normalized/],
    [{ componentType: 5125, normalized: true }, {}, /normalized/],
    [{ count: 0 }, {}, /Empty/],
    [{ count: -1 }, {}, /count/],
    [{ count: 1.5 }, {}, /count/],
    [{ bufferView: undefined, byteOffset: 0 }, {}, /without/],
    [{ bufferView: 1 }, {}, /bufferViews/],
    [{ byteOffset: 1 }, {}, /Misaligned/],
    [{}, { byteOffset: 1, byteLength: 12 }, /Misaligned/],
    [{ type: 'MAT2', componentType: 5121, byteOffset: 1 }, {}, /matrix/],
    [{}, { buffer: 1 }, /buffer 0/],
    [{}, { byteLength: 24 }, /Out-of-bounds/],
    [{}, { byteLength: 0 }, /Out-of-bounds/],
    [{ count: 2 }, { byteLength: 7 }, /exceeds/],
    [{ byteOffset: 4 }, { byteLength: 6 }, /exceeds/],
    [{}, { target: 34961 }, /target/],
    [{}, { target: 34963 }, /indices/],
    [{}, { byteStride: 0 }, /stride/],
    [{}, { byteStride: 6 }, /stride/],
    [{}, { byteStride: 256 }, /stride/],
    [{ type: 'VEC3' }, { byteStride: 8 }, /stride/],
    [{ count: 2 }, { byteStride: 20 }, /exceeds/],
    [{ min: [] }, {}, /min/],
    [{ max: [1] }, {}, /bound/],
    [{ componentType: 5121, max: [256] }, {}, /bound/],
  ]
  for (const [a, view, message] of malformed) expect(() => read(bytes, a, view)).toThrow(message)
  expect(() => read(bytes.subarray(0, 3), {}, { byteLength: 4 })).toThrow(/Out-of-bounds/)
  for (const n of [NaN, Infinity, -Infinity]) {
    bytes.writeFloatLE(n)
    expect(() => read(bytes, {})).toThrow(/non-finite float at byte/)
  }
})

test('rejects invalid sparse views, types, lengths, ordering and out-of-range replacements', () => {
  const bytes = Buffer.alloc(12)
  bytes[1] = 1
  const a = { ...scalar, count: 2, bufferView: undefined }
  function decode(patch: RecordValue = {}, ix: RecordValue = {}, data: RecordValue = {}) {
    const sparse = {
      count: 2,
      indices: { bufferView: 0, componentType: 5121 },
      values: { bufferView: 1 },
      ...patch,
    }
    const views = [
      { buffer: 0, byteLength: 2, ...ix },
      { buffer: 0, byteOffset: 4, byteLength: 8, ...data },
    ]
    return createAccessors(glb(bytes, [{ ...a, sparse }], views)).read(0)
  }
  for (const n of [0, 3]) expect(() => decode({ count: n })).toThrow(/sparse count/)
  expect(() => decode({ indices: { bufferView: 0, componentType: 5122 } })).toThrow(/index type/)
  expect(() => decode({ indices: { bufferView: 0, componentType: 5123, byteOffset: 1 } })).toThrow(
    /Misaligned/,
  )
  expect(() => decode({ values: { bufferView: 1, byteOffset: 2 } })).toThrow(/Misaligned/)
  for (const view of [{ byteStride: 4 }, { target: 34962 }]) {
    expect(() => decode({}, view)).toThrow(/sparse buffer/)
    expect(() => decode({}, {}, view)).toThrow(/sparse buffer/)
  }
  expect(() => decode({}, { byteLength: 1 })).toThrow(/exceeds/)
  expect(() => decode({}, {}, { byteLength: 7 })).toThrow(/exceeds/)
  for (const pair of [
    [0, 0],
    [1, 0],
    [0, 2],
  ]) {
    bytes.set(pair)
    expect(() => decode()).toThrow(/sparse index/)
  }
  bytes.set([0, 1])
  bytes.writeFloatLE(Infinity, 8)
  expect(() => decode()).toThrow(/non-finite/)
})

test('actual primitive and skin usage controls optional buffer view targets', () => {
  const view = { buffer: 0, byteLength: 16 }
  const mesh = (primitives: RecordValue[]) => ({ meshes: [{ primitives }] })
  const reader = (extra: RecordValue, patch: RecordValue = {}, a = scalar) =>
    createAccessors(glb(Buffer.alloc(16), [a, scalar], [{ ...view, ...patch }], extra))
  const primitive = { attributes: { _CUSTOM: 0 } }
  expect(reader(mesh([primitive, primitive])).read(0).values[0]).toBe(0)
  expect(() => reader(mesh([{ ...primitive, targets: [{ POSITION: 1 }] }])).read(0)).toThrow(
    /Missing stride/,
  )
  expect(() => reader(mesh([{ ...primitive, indices: 1 }]))).toThrow(/Conflicting uses/)
  expect(() => reader(mesh([primitive]), { target: 34963 }).read(0)).toThrow(/Conflicting target/)
  expect(() => reader(mesh([primitive]), {}, { ...scalar, componentType: 5121 }).read(0)).toThrow(
    /vertex/,
  )
  for (const extra of [
    mesh([{ indices: 0 }]),
    { skins: [{ inverseBindMatrices: 0 }] },
    { animations: [{ samplers: [{ input: 0, output: 1 }] }] },
  ])
    expect(() => reader(extra, { byteStride: 4 }).read(0)).toThrow(/stride/)
})

test('unknown optional metadata stays intact and required geometry compression never reads as zeros', () => {
  const extra = {
    extensionsUsed: ['VENDOR_custom'],
    extensions: { VENDOR_custom: { enabled: true } },
  }
  const g = glb(Buffer.alloc(4), [scalar], undefined, extra)
  expect(createAccessors(g).read(0).values[0]).toBe(0)
  expect(g.root.extensions).toEqual(extra.extensions)
  for (const id of [
    'KHR_draco_mesh_compression',
    'EXT_meshopt_compression',
    'KHR_meshopt_compression',
  ]) {
    expect(() => createAccessors({ ...g, root: { ...g.root, extensionsRequired: [id] } })).toThrow(
      /compression/,
    )
  }
})

test('preflight accounts for expanded size and repeated references charge the cache once', () => {
  const implicit = { type: 'SCALAR', count: maxWindow / 4, componentType: 5121 }
  const reader = createAccessors(
    glb(Buffer.alloc(4), [{ ...implicit, count: 0xffffffff }, implicit, implicit, scalar]),
  )
  expect(() => reader.read(0)).toThrow(/budget/)
  const a = reader.read(1)
  expect(a.values.byteLength).toBe(maxWindow)
  expect(a.values[0]).toBe(0)
  expect(reader.read(1)).toBe(a)
  expect(reader.read(2).values.byteLength).toBe(maxWindow)
  expect(() => reader.read(3)).toThrow(/budget/)
})
