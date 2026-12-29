import { describe, expect, it } from 'vitest'
import { PmxReader } from '../../../src/formats/pmx/reader'
import { readMorphs } from '../../../src/formats/pmx/morphs'

const limits = { vertices: 256, bones: 500, materials: 3 }

// Exercise the morph and display sections with deliberately different widths
// for vertex, material, bone, morph and rigid body references.
function fixture(version = 2.1) {
  const b = Buffer.alloc(2048).subarray(3)
  b.write('PMX ')
  b.writeFloatLE(version, 4)
  b.set([8, 1, 0, 1, 1, 1, 2, 1, 4], 8)
  let p = 17
  function int(value: number, width = 4) {
    const at = p
    p = b.writeIntLE(value, p, width)
    return at
  }
  function floats(...values: number[]) {
    for (const n of values) p = b.writeFloatLE(n, p)
  }
  function names() {
    int(5)
    p += b.write('a \u96ea', p)
    int(0)
  }
  function begin(type: number, size = 1) {
    names()
    b[p++] = type % 5
    b[p++] = type
    int(size)
    return p
  }
  const count = int(version === 2 ? 9 : 11)
  const group = begin(0)
  int(8, 1)
  floats(1.25)
  const vertex = begin(1)
  b[p++] = 255
  floats(0, 0.25, -0)
  const bone = begin(2)
  int(499, 2)
  floats(0, 0.125, 0, 0, 0, 0, -1)
  for (let type = 3; type <= 7; type++) {
    begin(type)
    b[p++] = 1
    floats(0.25, 0.25, type, -type)
  }
  const material = begin(8, 2)
  for (const slot of [-1, 2]) {
    int(slot, 1)
    b[p++] = Number(slot === 2)
    for (let i = 1; i <= 28; i++) floats(i)
  }
  let flip = 0,
    impulse = 0
  if (version !== 2) {
    flip = begin(9, 2)
    int(9, 1)
    floats(0.5)
    int(0, 1)
    floats(-0.25)
    impulse = begin(10)
    int(70000)
    b[p++] = 1
    floats(1, 2, 3, 4, 5, 6)
  }
  const displays = int(2)
  names()
  const special = p
  b[p++] = 1
  int(3)
  const first = p
  b[p++] = 0
  int(300, 2)
  b[p++] = 1
  int(8, 1)
  b[p++] = 0
  int(2, 2)
  names()
  b[p++] = 0
  int(0)
  return {
    bytes: b.subarray(0, p),
    count,
    group,
    vertex,
    bone,
    material,
    flip,
    impulse,
    displays,
    special,
    first,
  }
}

describe('PMX morphs and display frames', () => {
  it.each([2, 2.1])('locates complete records in PMX %s and keeps all source values', (version) => {
    const f = fixture(version)
    const snapshot = Buffer.from(f.bytes)
    const r = new PmxReader(f.bytes)
    const { morphs, displays } = readMorphs(r, limits)
    expect(r.remaining).toBe(0)
    expect(f.bytes).toEqual(snapshot)
    expect(morphs.length).toBe(version === 2 ? 9 : 11)
    for (const [id, m] of morphs.entries()) {
      expect(m).toMatchObject({
        id,
        type: id,
        panel: id % 5,
        name: { offset: m.offset, length: 5, value: 'a \u96ea' },
        nameEn: { value: '' },
      })
      expect(m.offset + m.length).toBe(morphs[id + 1]?.offset ?? f.displays)
      let end = m.offset + 19
      for (const entry of m.entries) {
        expect(entry.offset).toBe(end)
        end += entry.length
      }
      expect(end).toBe(m.offset + m.length)
    }
    expect(morphs[0]!.entries).toEqual([{ offset: f.group, length: 5, morph: 8, weight: 1.25 }])
    expect(morphs[1]!.entries).toEqual([
      { offset: f.vertex, length: 13, vertex: 255, displacement: [0, 0.25, -0] },
    ])
    expect(morphs[2]!.entries).toEqual([
      {
        offset: f.bone,
        length: 30,
        bone: 499,
        translation: [0, 0.125, 0],
        rotation: [0, 0, 0, -1],
      },
    ])
    for (let i = 3; i <= 7; i++)
      expect(morphs[i]!.entries).toMatchObject([
        { length: 17, vertex: 1, delta: [0.25, 0.25, i, -i] },
      ])
    const factors = {
      length: 114,
      diffuse: [1, 2, 3, 4],
      specular: [5, 6, 7],
      specularPower: 8,
      ambient: [9, 10, 11],
      edgeColor: [12, 13, 14, 15],
      edgeSize: 16,
      texture: [17, 18, 19, 20],
      sphere: [21, 22, 23, 24],
      toon: [25, 26, 27, 28],
    }
    expect(morphs[8]!.entries).toEqual([
      { offset: f.material, material: -1, operation: 0, ...factors },
      { offset: f.material + 114, material: 2, operation: 1, ...factors },
    ])
    if (version !== 2) {
      expect(morphs[9]!.entries).toEqual([
        { offset: f.flip, length: 5, morph: 9, weight: 0.5 },
        { offset: f.flip + 5, length: 5, morph: 0, weight: -0.25 },
      ])
      expect(morphs[10]!.entries).toEqual([
        {
          offset: f.impulse,
          length: 29,
          rigid: 70000,
          local: true,
          velocity: [1, 2, 3],
          torque: [4, 5, 6],
        },
      ])
    }
    expect(displays).toMatchObject([
      {
        offset: f.displays + 4,
        length: 26,
        id: 0,
        special: true,
        entries: [
          { offset: f.first, length: 3, kind: 'bone', index: 300 },
          { offset: f.first + 3, length: 2, kind: 'morph', index: 8 },
          { offset: f.first + 5, length: 3, kind: 'bone', index: 2 },
        ],
      },
      { id: 1, special: false, entries: [] },
    ])
    expect(displays[1]!.offset + displays[1]!.length).toBe(f.bytes.length)
  })

  it('accepts a group that targets a flip and preserves a zero impulse', () => {
    const f = fixture()
    f.bytes[f.group] = 9
    f.bytes.fill(0, f.impulse + 4, f.impulse + 29)
    const { morphs } = readMorphs(new PmxReader(f.bytes), limits)
    expect(morphs[0]!.entries).toMatchObject([{ morph: 9 }])
    expect(morphs[10]!.entries).toMatchObject([
      { local: false, velocity: [0, 0, 0], torque: [0, 0, 0] },
    ])
  })

  it.each([9, 10])('rejects type %i even with no entries in PMX 2.0', (type) => {
    const f = fixture(2)
    f.bytes[f.group - 5] = type
    f.bytes.writeInt32LE(0, f.group - 4)
    expect(() => readMorphs(new PmxReader(f.bytes), limits)).toThrow(/requires PMX 2.1/)
  })
  it('rejects an unsigned vertex past the vertex table', () => {
    expect(() => readMorphs(new PmxReader(fixture().bytes), { ...limits, vertices: 255 })).toThrow(
      /vertex index/,
    )
  })

  type Fixture = ReturnType<typeof fixture>
  const faults: [string, (f: Fixture) => number, RegExp][] = [
    ['morph count', (f) => f.bytes.writeInt32LE(-1, f.count), /morph count/],
    ['panel', (f) => f.bytes.writeUInt8(5, f.group - 6), /panel/],
    ['type', (f) => f.bytes.writeUInt8(11, f.group - 5), /Unknown morph type/],
    ['entry count', (f) => f.bytes.writeInt32LE(2147483647, f.group - 4), /morph entry count/],
    ['group self reference', (f) => f.bytes.writeInt8(0, f.group), /Nested group/],
    ['group reference', (f) => f.bytes.writeInt8(11, f.group), /morph index/],
    ['bone reference', (f) => f.bytes.writeInt16LE(-1, f.bone), /bone index/],
    ['rotation value', (f) => f.bytes.writeFloatLE(NaN, f.bone + 26), /Non-finite/],
    ['material slot', (f) => f.bytes.writeInt8(3, f.material), /material index/],
    ['material sentinel', (f) => f.bytes.writeInt8(-2, f.material), /material index/],
    ['material operation', (f) => f.bytes.writeUInt8(2, f.material + 1), /material operation/],
    ['flip target', (f) => f.bytes.writeInt8(-1, f.flip), /morph index/],
    ['rigid body', (f) => f.bytes.writeInt32LE(-1, f.impulse), /rigid body/],
    ['impulse frame', (f) => f.bytes.writeUInt8(2, f.impulse + 4), /impulse local/],
    ['display count', (f) => f.bytes.writeInt32LE(-1, f.displays), /display count/],
    ['special flag', (f) => f.bytes.writeUInt8(2, f.special), /special display/],
    ['display size', (f) => f.bytes.writeInt32LE(-1, f.special + 1), /display entry count/],
    ['display kind', (f) => f.bytes.writeUInt8(2, f.first), /display entry flag/],
    ['display bone', (f) => f.bytes.writeInt16LE(500, f.first + 1), /bone index/],
    ['display morph', (f) => f.bytes.writeInt8(11, f.first + 4), /morph index/],
  ]
  it.each(faults)('rejects an invalid %s', (_, change, message) => {
    const f = fixture()
    change(f)
    expect(() => readMorphs(new PmxReader(f.bytes), limits)).toThrow(message)
  })
  it('rejects every truncation, including inside the last display group', () => {
    const { bytes } = fixture()
    for (let end = 17; end < bytes.length; end++)
      expect(() => readMorphs(new PmxReader(bytes.subarray(0, end)), limits)).toThrow(/PMX at byte/)
  })
})
