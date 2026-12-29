import { expect, test } from 'vitest'
import { PmxReader } from '../../../src/formats/pmx/reader'
import { readSurface } from '../../../src/formats/pmx/surface'

function int(n: number, size = 4) {
  const b = Buffer.alloc(size)
  b.writeIntLE(n, 0, size)
  return b
}

function floats(...values: number[]) {
  const b = Buffer.alloc(values.length * 4)
  values.forEach((v, i) => b.writeFloatLE(v, 4 * i))
  return b
}

function text(value = '', encoding: BufferEncoding = 'utf8') {
  const b = Buffer.from(value, encoding)
  return Buffer.concat([int(b.length), b])
}

function header(version = 2.1, settings = [1, 4, 4, 2, 1, 2, 4, 1]) {
  return Buffer.concat([Buffer.from('PMX '), floats(version), Buffer.from([8, ...settings])])
}

function material(shared: boolean) {
  return Buffer.concat([
    text('Cloth'),
    text(),
    floats(1.25, 0.25, -1, 1, 4, 5, 6, 32, 7, 8, 9),
    Buffer.of(0x31),
    floats(0, 0.25, 0.5, 1, -0.5),
    int(0, 2),
    int(-1, 2),
    Buffer.of(3, Number(shared)),
    shared ? Buffer.of(9) : int(1, 2),
    text('note'),
    int(3),
  ])
}

// Each payload is authored separately so a wrong slot count misaligns the following vertex.
function fixture() {
  const four = Buffer.concat([
    int(4, 2),
    int(-1, 2),
    int(8, 2),
    int(600, 2),
    floats(-0.25, 0, 1.5, 0.5),
  ])
  const two = Buffer.concat([int(257, 2), int(2, 2), floats(1.25)])
  const payloads = [
    int(0, 2),
    two,
    four,
    Buffer.concat([two, floats(1, 2, 3, 4, 5, 6, 7, 8, 9)]),
    four,
  ]
  const vertices = payloads.map((payload, i) =>
    Buffer.concat([
      floats(i, i % 2, -i, 0, 0, -1, i / 4, -0.25),
      floats(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, i),
      Buffer.of(i),
      payload,
      floats(-i),
    ]),
  )
  return Buffer.concat([
    header(),
    text('\ufeffA\u{1f4a1}'),
    text('A'),
    text('\0line\r\n'),
    text(),
    int(5),
    ...vertices,
    int(6),
    ...[0, 2, 1, 2, 4, 3].map((i) => int(i)),
    int(2),
    text('part\\base.png'),
    text('toon.bmp'),
    int(2),
    material(false),
    material(true),
  ])
}

const parse = (bytes: Uint8Array) => readSurface(new PmxReader(bytes))

test('preserves PMX 2.1 metadata, vertex order and all five deformation layouts', () => {
  const source = fixture()
  const input = Buffer.concat([Buffer.of(0), source, int(400)]).subarray(1)
  const r = new PmxReader(input)
  expect(r.version).toBe('2.1')
  expect(r.encoding).toBe('utf-8')
  expect(r.extraUV).toBe(4)
  expect(r.widths).toEqual({ vertex: 4, texture: 2, material: 1, bone: 2, morph: 4, rigid: 1 })
  const s = readSurface(r)
  expect(s.offset).toBe(17)
  expect(s.length).toBe(source.length - s.offset)
  expect(s.name).toEqual({ value: '\ufeffA\u{1f4a1}', offset: 17, length: 8 })
  expect(s.nameEn).toEqual({ value: 'A', offset: 29, length: 1 })
  expect(s.comment.value).toBe('\0line\r\n')
  expect(s.commentEn.value).toBe('')
  expect(s.vertexCount).toBe(5)
  expect(s.positions.slice(9, 12)).toEqual(Float32Array.of(3, 1, -3))
  expect(s.normals.slice(-3)).toEqual(Float32Array.of(0, 0, -1))
  expect(s.uv.slice(4, 6)).toEqual(Float32Array.of(0.5, -0.25))
  expect(s.extraUV.map((c) => [...c.slice(-4)])).toEqual([
    [1, 2, 3, 4],
    [5, 6, 7, 8],
    [9, 10, 11, 12],
    [13, 14, 15, 4],
  ])
  expect([...s.edgeScale]).toEqual([-0, -1, -2, -3, -4])
  expect([...s.deforms]).toEqual([0, 1, 2, 3, 4])
  expect([...s.joints]).toEqual([
    0, -1, -1, -1, 257, 2, -1, -1, 4, -1, 8, 600, 257, 2, -1, -1, 4, -1, 8, 600,
  ])
  expect([...s.weights]).toEqual([
    1, 0, 0, 0, 1.25, -0.25, 0, 0, -0.25, 0, 1.5, 0.5, 1.25, -0.25, 0, 0, -0.25, 0, 1.5, 0.5,
  ])
  expect(s.sdef?.c.slice(9, 12)).toEqual(Float32Array.of(1, 2, 3))
  expect(s.sdef?.r0.slice(9, 12)).toEqual(Float32Array.of(4, 5, 6))
  expect(s.sdef?.r1.slice(9, 12)).toEqual(Float32Array.of(7, 8, 9))
  expect(Array.from(s.vertexOffsets, (at) => input.readFloatLE(at))).toEqual([0, 1, 2, 3, 4])
  expect(s.indices).toEqual(Uint32Array.of(0, 2, 1, 2, 4, 3))
  expect(input.readUInt32LE(s.indicesOffset - 4)).toBe(6)
  expect(r.offset).toBe(source.length)
  expect(r.i32()).toBe(400)
  expect(input.subarray(0, source.length)).toEqual(source)
})

test('reads exact material ranges with texture-table and built-in toon references', () => {
  const input = fixture()
  const s = parse(input)
  expect(s.textures.map((t) => t.value)).toEqual(['part\\base.png', 'toon.bmp'])
  const [a, b] = s.materials
  expect(a).toMatchObject({
    name: { value: 'Cloth' },
    nameEn: { value: '' },
    diffuse: [1.25, 0.25, -1, 1],
    specular: [4, 5, 6],
    shininess: 32,
    ambient: [7, 8, 9],
    flags: 0x31,
    edgeColor: [0, 0.25, 0.5, 1],
    edgeSize: -0.5,
    textureIndex: 0,
    sphereTextureIndex: -1,
    sphereMode: 3,
    sharedToon: false,
    toonIndex: 1,
    memo: { value: 'note' },
    firstIndex: 0,
    indexCount: 3,
  })
  expect(b).toMatchObject({ sharedToon: true, toonIndex: 9, firstIndex: 3, indexCount: 3 })
  for (const m of s.materials) {
    expect(input.subarray(m.offset, m.offset + m.length)).toEqual(material(m.sharedToon))
    expect(input.readFloatLE(m.diffuseOffset)).toBe(1.25)
  }
})

test('accepts empty PMX 2.0 geometry and UTF-16LE names without consuming the next section', () => {
  const input = Buffer.concat([
    header(2, [0, 0, 1, 1, 1, 1, 1, 1]),
    text('x\u{1f4a1}', 'utf16le'),
    Buffer.alloc(28),
    int(7),
  ])
  const r = new PmxReader(input)
  const s = readSurface(r)
  expect(r.version).toBe('2.0')
  expect(r.encoding).toBe('utf-16le')
  expect(s.name).toEqual({ value: 'x\u{1f4a1}', offset: 17, length: 6 })
  expect(s.sdef).toBeNull()
  expect(s.indices).toEqual(new Uint16Array())
  expect(s.materials).toEqual([])
  expect(r.i32()).toBe(7)
})

test('preserves header extensions and handles the shortest vertex and material records', () => {
  const head = header(2, [0, 0, 1, 1, 1, 1, 1, 1])
  head[8] = 10
  const input = Buffer.concat([
    head,
    Buffer.of(254, 1),
    Buffer.alloc(16),
    int(256),
    Buffer.alloc(256 * 38),
    int(3),
    Buffer.of(0, 255, 128),
    int(0),
    int(1),
    Buffer.alloc(8 + 65),
    Buffer.of(255, 255, 0, 0, 255),
    text(),
    int(3),
  ])
  const r = new PmxReader(input)
  expect(r.extraGlobals).toEqual(Uint8Array.of(254, 1))
  const s = readSurface(r)
  expect(s.offset).toBe(19)
  expect(s.vertexCount).toBe(256)
  expect(s.indices).toEqual(Uint16Array.of(0, 255, 128))
  expect(s.materials[0]).toMatchObject({
    length: 86,
    textureIndex: -1,
    sphereTextureIndex: -1,
    toonIndex: -1,
  })
  expect(r.remaining).toBe(0)
})

test.each([1, 2, 4])(
  'reads %i-byte vertex indices unsigned and all other index kinds signed',
  (width) => {
    const input = Buffer.concat([
      header(2, [1, 0, ...Array<number>(6).fill(width)]),
      Buffer.alloc(width * 6, 255),
    ])
    const r = new PmxReader(input)
    expect(r.index('vertex')).toBe(2 ** (width * 8) - 1)
    for (const kind of ['texture', 'material', 'bone', 'morph', 'rigid'] as const)
      expect(r.index(kind)).toBe(-1)
    expect(() => r.index('bone')).toThrow(/Truncated/)
  },
)

test('rejects invalid PMX versions, global settings, index widths and text encodings', () => {
  for (const [at, value] of [
    [0, 0],
    [3, 0],
    [8, 7],
    [8, 9],
    [9, 2],
    [10, 5],
    [11, 0],
    [12, 3],
    [13, 5],
    [14, 8],
    [15, 0],
    [16, 8],
  ] as const) {
    const bytes = header()
    bytes[at] = value
    expect(() => new PmxReader(bytes)).toThrow(/PMX at byte/)
  }
  for (const v of [2.01, 2.2, NaN]) expect(() => new PmxReader(header(v))).toThrow(/PMX at byte/)
  const utf16 = header(2, [0, 0, 1, 1, 1, 1, 1, 1])
  expect(() => parse(Buffer.concat([header(), int(-1)]))).toThrow(/text byte/)
  expect(() => parse(Buffer.concat([header(), int(1), Buffer.of(0xff)]))).toThrow(/utf-8/)
  expect(() => parse(Buffer.concat([utf16, int(1), Buffer.of(0)]))).toThrow(/Odd UTF-16LE/)
  expect(() => parse(Buffer.concat([utf16, int(2), Buffer.of(0, 0xd8)]))).toThrow(/utf-16le/)
})

test('rejects impossible counts and invalid data before passing it on to geometry consumers', () => {
  const input = fixture()
  const s = parse(input)
  const corrupt = (at: number, bytes: Buffer) => {
    const changed = Buffer.from(input)
    bytes.copy(changed, at)
    return () => parse(changed)
  }
  expect(corrupt(4, floats(2))).toThrow(/QDEF/)
  expect(corrupt(s.vertexOffsets[0]! - 4, int(0x7fffffff))).toThrow(/vertex count/)
  expect(corrupt(s.vertexOffsets[0]! + 96, Buffer.of(5))).toThrow(/deformation/)
  for (const at of [
    s.vertexOffsets[0]!,
    s.vertexOffsets[1]! + 101,
    s.vertexOffsets[3]! + 105,
    s.materials[0]!.diffuseOffset,
  ]) {
    expect(corrupt(at, floats(Infinity))).toThrow(/Non-finite/)
  }
  expect(corrupt(s.indicesOffset - 4, int(-1))).toThrow(/face index count/)
  expect(corrupt(s.indicesOffset - 4, int(5))).toThrow(/triangle/)
  for (const i of [5, -1]) expect(corrupt(s.indicesOffset, int(i))).toThrow(/Vertex index/)
  expect(corrupt(s.indicesOffset + 24, int(0x7fffffff))).toThrow(/texture count/)
  expect(corrupt(s.materials[0]!.offset - 4, int(0x7fffffff))).toThrow(/material count/)
  const memo = s.materials[1]!.memo.offset
  expect(corrupt(memo - 3, Buffer.of(4))).toThrow(/sphere mode/)
  expect(corrupt(memo - 2, Buffer.of(2))).toThrow(/toon flag/)
  expect(corrupt(memo - 1, Buffer.of(10))).toThrow(/toon index/)
  for (const n of [-3, 1, 6])
    expect(corrupt(input.length - 4, int(n))).toThrow(/material index range/)
  expect(corrupt(input.length - 4, int(0))).toThrow(/do not cover/)
})

test('every truncated prefix is rejected by the PMX cursor', () => {
  const input = fixture()
  for (let n = 0; n < input.length; n++)
    expect(() => parse(input.subarray(0, n))).toThrow(/PMX at byte/)
})
