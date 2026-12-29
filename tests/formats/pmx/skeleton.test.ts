import { describe, expect, it } from 'vitest'
import { PmxReader } from '../../../src/formats/pmx/reader'
import { readSkeleton } from '../../../src/formats/pmx/skeleton'

function header(width: number, version = 2.1) {
  const b = Buffer.alloc(17, 1)
  b.write('PMX ')
  b.writeFloatLE(version, 4)
  b[8] = 8
  b[9] = version === 2 ? 0 : 1
  b[10] = 0
  b[14] = width
  return b
}

// A PMX header followed directly by the bone section under test.
function fixture(width = 1, version = 2.1) {
  const b = Buffer.alloc(1024).subarray(7)
  let p = header(width, version).copy(b)
  function i32(value: number) {
    const at = p
    p = b.writeInt32LE(value, p)
    return at
  }
  function index(value: number) {
    const at = p
    p = b.writeIntLE(value, p, width)
    return at
  }
  function floats(...values: number[]) {
    const at = p
    for (const n of values) p = b.writeFloatLE(n, p)
    return at
  }
  function text(value: string) {
    const raw = Buffer.from(value, version === 2 ? 'utf16le' : 'utf8')
    i32(raw.length)
    p += raw.copy(b, p)
  }
  function bone(parent: number, layer: number, flags: number) {
    text('joint \u03bb')
    text('')
    const position = floats(1.25, 2.5, -4)
    const at = index(parent)
    i32(layer)
    p = b.writeUInt16LE(flags, p)
    return { position, parent: at }
  }
  const count = i32(4)
  const first = bone(3, -3, 0x3fbf)
  const tail = index(1)
  const append = index(2)
  const weight = floats(-1.25)
  floats(0, 1, 0, 1, 0, 0, 0, 0, -1)
  i32(-123456)
  const target = index(1)
  const iterations = i32(512)
  floats(0.25)
  const links = i32(2)
  const link = index(2)
  const limit = p
  b[p++] = 1
  floats(-2, -1, -0.5, 2, 1, 0.5)
  index(3)
  b[p++] = 0
  const second = bone(2, 1, 0x100)
  floats(-1, -2, -3)
  const grant = index(3)
  floats(1.25)
  const third = bone(-1, 1, 0x201)
  index(-1)
  const source = index(1)
  floats(0)
  const fourth = bone(2, -2, 1)
  index(0)
  return {
    bytes: b.subarray(0, p),
    count,
    first,
    tail,
    append,
    weight,
    target,
    iterations,
    links,
    link,
    limit,
    second,
    grant,
    third,
    source,
    fourth,
  }
}

describe('PMX bone tables', () => {
  it.each([
    [1, 2],
    [2, 2.1],
    [4, 2.1],
  ] as const)('keeps %i-byte references and options in PMX %s', (width, version) => {
    const f = fixture(width, version)
    const copy = Buffer.from(f.bytes)
    const reader = new PmxReader(f.bytes)
    const { bones, order, deformOrder } = readSkeleton(reader)
    expect(reader.remaining).toBe(0)
    expect(f.bytes).toEqual(copy)
    expect(order).toEqual([2, 3, 0, 1])
    expect(deformOrder).toEqual([3, 1, 2, 0])
    expect(bones.map((b) => b.parent)).toEqual([3, 2, -1, 2])
    for (const [id, b] of bones.entries()) {
      expect(b.id).toBe(id)
      expect(b.name.value).toBe('joint \u03bb')
      expect(b.name.offset).toBe(b.offset)
      expect(b.name.length).toBe(version === 2 ? 14 : 8)
      expect(b.nameEn.value).toBe('')
      expect(b.offset + b.length).toBe(bones[id + 1]?.offset ?? f.bytes.length)
    }
    const root = bones[0]!
    expect(root).toMatchObject({
      offset: 21,
      positionOffset: f.first.position,
      position: [1.25, 2.5, -4],
      layer: -3,
      flags: 0x3fbf,
      rotatable: true,
      movable: true,
      visible: true,
      enabled: true,
      afterPhysics: true,
      tail: { bone: 1 },
      append: { parent: 2, weight: -1.25, local: true, rotation: true, translation: true },
      fixedAxis: [0, 1, 0],
      localAxes: { x: [1, 0, 0], z: [0, 0, -1] },
      externalParent: -123456,
      ik: {
        offset: f.target,
        target: 1,
        iterations: 512,
        angleLimit: 0.25,
        links: [
          {
            offset: f.link,
            length: width + 25,
            bone: 2,
            limits: { lower: [-2, -1, -0.5], upper: [2, 1, 0.5] },
          },
          { length: width + 1, bone: 3, limits: null },
        ],
      },
    })
    expect(bones[1]).toMatchObject({
      afterPhysics: false,
      tail: { displacement: [-1, -2, -3] },
      append: { local: false, rotation: true, translation: false, weight: 1.25 },
      ik: null,
    })
    expect(bones[2]).toMatchObject({
      tail: { bone: -1 },
      append: { rotation: false, translation: true, weight: 0 },
    })
    expect(bones[3]).toMatchObject({
      tail: { bone: 0 },
      append: null,
      externalParent: null,
      localAxes: null,
      fixedAxis: null,
    })
  })

  it('orders a deep reversed chain without recursing or changing its indices', () => {
    const size = 20000
    const bytes = Buffer.alloc(21 + size * 34)
    header(4).copy(bytes)
    bytes.writeInt32LE(size, 17)
    for (let i = 0; i < size; i++) {
      const offset = 21 + i * 34
      bytes.writeInt32LE(i === size - 1 ? -1 : i + 1, offset + 20)
      bytes.writeUInt16LE(1, offset + 28)
      bytes.writeInt32LE(-1, offset + 30)
    }
    const { order, bones } = readSkeleton(new PmxReader(bytes))
    expect(order.length).toBe(size)
    expect(order.every((id, i) => id === size - 1 - i)).toBe(true)
    expect(bones.every((b, i) => b.id === i)).toBe(true)
  })

  it('accepts an empty table and leaves the next section untouched', () => {
    const bytes = Buffer.concat([header(1), Buffer.alloc(4), Buffer.from([42])])
    const r = new PmxReader(bytes)
    expect(readSkeleton(r)).toEqual({ bones: [], order: [], deformOrder: [] })
    expect(r.u8()).toBe(42)
  })

  type Fixture = ReturnType<typeof fixture>
  const faults: [string, (f: Fixture) => number, RegExp][] = [
    ['negative count', (f) => f.bytes.writeInt32LE(-1, f.count), /bone count/],
    ['missing parent', (f) => f.bytes.writeInt8(4, f.first.parent), /bone parent/],
    ['bad parent sentinel', (f) => f.bytes.writeInt8(-2, f.first.parent), /bone parent/],
    ['self parent', (f) => f.bytes.writeInt8(0, f.first.parent), /Cyclic parent/],
    ['long cycle', (f) => f.bytes.writeInt8(0, f.third.parent), /Cyclic parent/],
    ['append cycle', (f) => f.bytes.writeInt8(2, f.grant), /Cyclic append/],
    ['tail index', (f) => f.bytes.writeInt8(4, f.tail), /bone tail/],
    ['append index', (f) => f.bytes.writeInt8(-1, f.append), /append parent/],
    ['non-finite weight', (f) => f.bytes.writeFloatLE(Infinity, f.weight), /Non-finite/],
    ['target', (f) => f.bytes.writeInt8(4, f.target), /IK target/],
    ['iterations', (f) => f.bytes.writeInt32LE(-1, f.iterations), /iteration/],
    ['link count', (f) => f.bytes.writeInt32LE(2147483647, f.links), /IK link count/],
    ['link', (f) => f.bytes.writeInt8(-1, f.link), /IK link index/],
    ['angle limits', (f) => f.bytes.writeUInt8(2, f.limit), /limit flag/],
  ]
  it.each(faults)('rejects invalid %s', (_, change, message) => {
    const f = fixture()
    change(f)
    expect(() => readSkeleton(new PmxReader(f.bytes))).toThrow(message)
  })
  it('rejects each truncated bone section', () => {
    const { bytes } = fixture(4)
    for (let end = 17; end < bytes.length; end++)
      expect(() => readSkeleton(new PmxReader(bytes.subarray(0, end)))).toThrow(/PMX at byte/)
  })
})
