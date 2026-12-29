import { describe, expect, it } from 'vitest'
import { readVrma, verifyVrma, writeVrma } from '../../src/formats/vrma'
import { sampleVrma } from '../fixtures/vrma'
import { parseGlb } from '../../src/formats/glb'

interface Animation {
  channels: { sampler: number; target: { node: number; path: string } }[]
  samplers: { input: number; output: number; interpolation?: string }[]
}
interface Fixture {
  animations: Animation[]
  accessors: {
    bufferView: number
    byteOffset?: number
    componentType: number
    count: number
    type: string
    min?: number[]
    max?: number[]
  }[]
  bufferViews: { byteOffset: number; byteLength: number; buffer: number }[]
  buffers: { byteLength: number }[]
  nodes: object[]
  extensions: {
    VRMC_vrm_animation: {
      specVersion: string
      expressions: {
        preset: { happy: { node: number } }
        custom?: Record<string, { node: number }>
      }
      humanoid: { humanBones: Record<string, { node: number }> }
    }
  }
}

const a = 'animation/0/channel/1/key/3'
const b = 'animation/1/channel/1/key/3'
const changes = new Map([[b, 0.375]])

// Read the fixture directly with Node buffers, independently of the GLB codec.
function open(bytes: Uint8Array) {
  const raw = Buffer.from(bytes)
  expect(raw.readUInt32LE(8)).toBe(raw.length)
  const end = 20 + raw.readUInt32LE(12)
  const text = raw.toString('utf8', 20, end)
  const root: Fixture = JSON.parse(text)
  const bin = raw.subarray(end + 8, end + 8 + raw.readUInt32LE(end))
  const tail = raw.subarray(end + 8 + bin.length)
  return { root, bin, tail, text }
}

function repack(text: string, bin: Buffer, tail = Buffer.alloc(0)) {
  const body = Buffer.from(text)
  const size = Math.ceil(body.length / 4) * 4
  const head = Buffer.alloc(20 + size + 8, 32)
  head.write('glTF')
  head.writeUInt32LE(2, 4)
  head.writeUInt32LE(head.length + bin.length + tail.length, 8)
  head.writeUInt32LE(size, 12)
  head.write('JSON', 16)
  body.copy(head, 20)
  head.writeUInt32LE(bin.length, 20 + size)
  head.write('BIN\0', 24 + size)
  return Buffer.concat([head, bin, tail])
}

function modify(bytes: Uint8Array, change: (root: Fixture, bin: Buffer) => void) {
  const { root, bin } = open(bytes)
  change(root, bin)
  return repack(JSON.stringify(root), bin)
}

function peaks(input: Uint8Array) {
  const { root, bin } = open(input)
  return root.animations.map((clip) => {
    const i = clip.samplers[clip.channels[1]!.sampler]!.output
    const accessor = root.accessors[i]!
    const at = root.bufferViews[accessor.bufferView]!.byteOffset + (accessor.byteOffset ?? 0)
    return bin.readFloatLE(at + 36)
  })
}

describe('VRMA expression keys', () => {
  it('resolves absolute offsets from a parsed container inside a larger buffer', () => {
    const bytes = sampleVrma()
    const outer = new Uint8Array(bytes.length + 17).fill(0xff)
    outer.set(bytes, 7)
    const glb = parseGlb(outer.subarray(7, 7 + bytes.length))
    expect(readVrma(glb)).toEqual(readVrma(bytes))
    for (const field of readVrma(glb).fields)
      expect(new DataView(outer.buffer).getFloat32(7 + field.offset, true)).toBe(field.value)
  })

  it('resolves shared keys by channel and preserves an unedited input byte for byte', () => {
    const sample = sampleVrma()
    const wrapped = Buffer.concat([Buffer.alloc(7), sample, Buffer.alloc(1)]).subarray(7, -1)
    const { fields, version } = readVrma(wrapped)
    expect(version).toBe('1.0')
    expect(fields).toHaveLength(14)
    expect(fields[3]!.id).toBe(a)
    expect(fields[10]).toEqual({
      id: b,
      label: 'Clip 2 · Happy · 1.5 s',
      value: 1,
      offset: fields[3]!.offset,
    })
    expect(wrapped.readFloatLE(fields[10]!.offset)).toBe(1)
    const untouched = writeVrma(wrapped, new Map([[b, 1]]))
    expect(untouched).toEqual(sample)
    verifyVrma(wrapped, untouched, new Map())
    wrapped[0] = 0
    expect(untouched).toEqual(sample)
  })

  it('distinguishes signed zero in the edited sample and rejects float32 underflow', () => {
    const source = sampleVrma()
    const key = readVrma(source).fields[0]!
    expect(key.value).toBe(0)
    const update = new Map([[key.id, -0]])
    const copy = writeVrma(source, update)
    verifyVrma(source, copy, update)
    const { fields } = readVrma(copy)
    expect(fields[0]!.value).toBe(-0)
    expect(fields[7]!.value).toBe(0)
    expect(Buffer.from(copy).readUInt32LE(fields[0]!.offset)).toBe(0x80000000)
    expect(writeVrma(copy, update)).toEqual(copy)
    expect(() => verifyVrma(source, source, update)).toThrow('Incorrect weight')
    expect(() => writeVrma(source, new Map([[key.id, Number.MIN_VALUE]]))).toThrow('underflows')
  })

  it('isolates one clip, then edits the other after reopening without growing the BIN again', () => {
    const source = sampleVrma()
    const original = open(source)
    const copy = writeVrma(source, changes)
    verifyVrma(source, copy, changes)
    expect(source).toEqual(sampleVrma())
    expect(peaks(copy)).toEqual([1, 0.375])
    const { root, bin } = open(copy)
    expect(root.accessors).toHaveLength(5)
    expect(root.accessors[4]).toEqual({
      ...original.root.accessors[2],
      bufferView: 4,
      max: [0.375, 0, 0],
    })
    expect(root.bufferViews[4]).toEqual({ buffer: 0, byteOffset: 336, byteLength: 84 })
    expect(root.buffers[0]!.byteLength).toBe(420)
    expect(bin.subarray(0, 336)).toEqual(original.bin)
    const expected = Buffer.from(original.bin.subarray(140, 224))
    expected.writeFloatLE(0.375, 36)
    expect(bin.subarray(336)).toEqual(expected)
    // The sample's right arm and gaze hold unit quarter-turns at 0.5 and 2.5 seconds.
    expect(bin.readFloatLE(28 + 16 + 8)).toBe(Math.fround(-Math.SQRT1_2))
    expect(bin.readFloatLE(224 + 5 * 16 + 4)).toBe(Math.fround(Math.SQRT1_2))
    const reopened = Uint8Array.from(copy)
    const next = new Map([[a, 0.7]])
    const twice = writeVrma(reopened, next)
    verifyVrma(reopened, twice, next)
    expect(peaks(twice)).toEqual([Math.fround(0.7), 0.375])
    expect(open(twice).bin.length).toBe(420)
    expect(peaks(copy)).toEqual([1, 0.375])
  })

  it('groups edits by output, even when values change on both sides of a shared accessor', () => {
    const input = sampleVrma()
    const edits = new Map([
      [b, 0.375],
      [b.replace('key/3', 'key/2'), 0.8],
      [a, 0.25],
    ])
    const output = writeVrma(input, edits)
    verifyVrma(input, output, edits)
    expect(peaks(output)).toEqual([0.25, 0.375])
    const { root, bin } = open(output)
    expect(root.accessors).toHaveLength(6)
    expect(bin.length).toBe(336 + 2 * 84)
    expect(root.accessors[5]!.max).toEqual([Math.fround(0.8), 0, 0])
    expect(bin.readFloatLE(420 + 24)).toBe(Math.fround(0.8))
  })

  it('detects readable files with shared writes, stale results and unrequested side effects', () => {
    const input = sampleVrma()
    const shared = modify(input, (root, bin) => {
      root.accessors[2]!.max = [0.375, 0, 0]
      bin.writeFloatLE(0.375, 176)
    })
    expect(peaks(shared)).toEqual([0.375, 0.375])
    expect(() => verifyVrma(input, shared, changes)).toThrow(a)
    expect(() => verifyVrma(input, input, changes)).toThrow(b)
    const correct = writeVrma(input, changes)
    const wrongArm = modify(correct, (_, bin) => bin.writeFloatLE(0, 52))
    expect(() => verifyVrma(input, wrongArm, changes)).toThrow(/BIN/)
    const wrongGaze = modify(correct, (root) => {
      root.animations[1]!.channels[2]!.sampler = 0
    })
    expect(() => verifyVrma(input, wrongGaze, changes)).toThrow(/reference/)
    const wrongBounds = modify(correct, (root) => {
      root.accessors[4]!.max = [1, 0, 0]
    })
    expect(() => verifyVrma(input, wrongBounds, changes)).toThrow(/metadata/)
  })

  it('preserves opaque JSON tokens and trailing chunks without rounding large integers', () => {
    const { text, bin } = open(sampleVrma())
    const opaque = '"EXT_data":{"pathID":9876543210987654321,"text":"A{B}C"}'
    const source = repack(
      text
        .replace('"extensions":{', '"extensions":{' + opaque + ',')
        .replace('["VRMC_vrm_animation"]', '["VRMC_vrm_animation","EXT_data"]'),
      bin,
      Buffer.from([4, 0, 0, 0, 65, 66, 67, 68, 1, 2, 3, 4]),
    )
    const output = writeVrma(source, changes)
    verifyVrma(source, output, changes)
    expect(open(output).text).toContain(opaque)
    expect(open(output).tail).toEqual(open(source).tail)
    output[output.length - 1] = 0
    expect(() => verifyVrma(source, output, changes)).toThrow(/trailing/)
  })

  it('splits a shared sampler when changing one custom expression inside a clip', () => {
    const input = modify(sampleVrma(), (root) => {
      const node = root.nodes.push({ name: 'Second expression' }) - 1
      root.extensions.VRMC_vrm_animation.expressions.custom = { ears: { node } }
      root.animations[1]!.channels.push({ sampler: 1, target: { node, path: 'translation' } })
    })
    const key = 'animation/1/channel/3/key/3'
    const edit = new Map([[key, 0.125]])
    const out = writeVrma(input, edit)
    verifyVrma(input, out, edit)
    const clip = open(out).root.animations[1]!
    expect(clip.samplers).toHaveLength(4)
    expect(clip.channels[3]!.sampler).toBe(3)
    expect(peaks(out)).toEqual([1, 1])
    expect(readVrma(out).fields.find((f) => f.id === key)).toMatchObject({
      label: 'Clip 2 · ears · 1.5 s',
      value: 0.125,
    })
  })

  it("copies only an accessor's range despite a view prefix and a second alias", () => {
    const input = modify(sampleVrma(), (root) => {
      root.bufferViews[2]!.byteOffset -= 4
      root.bufferViews[2]!.byteLength += 4
      root.accessors[2]!.byteOffset = 4
      const alias = root.accessors.push({ ...root.accessors[2]! }) - 1
      root.animations[1]!.samplers[1]!.output = alias
    })
    const out = writeVrma(input, changes)
    verifyVrma(input, out, changes)
    expect(open(out).bin.length).toBe(420)
    expect(open(out).root.accessors[5]!.byteOffset).toBe(0)
    expect(peaks(out)).toEqual([1, 0.375])
  })

  it('edits cubic spline values while retaining incoming and outgoing tangents', () => {
    const { root, bin } = open(sampleVrma())
    for (const clip of root.animations) clip.samplers[1]!.interpolation = 'CUBICSPLINE'
    const vectors = Buffer.alloc(7 * 36)
    for (let i = 0; i < 7; i++) {
      vectors.writeFloatLE(-2, i * 36)
      vectors.writeFloatLE(i === 3 ? 1 : 0, i * 36 + 12)
      vectors.writeFloatLE(2, i * 36 + 24)
    }
    root.bufferViews[2] = { buffer: 0, byteOffset: 336, byteLength: vectors.length }
    root.buffers[0]!.byteLength += vectors.length
    Object.assign(root.accessors[2]!, { count: 21, min: [-2, 0, 0], max: [2, 0, 0] })
    const input = repack(JSON.stringify(root), Buffer.concat([bin, vectors]))
    const output = writeVrma(input, changes)
    verifyVrma(input, output, changes)
    expect(readVrma(output).fields[10]!.value).toBe(0.375)
    vectors.writeFloatLE(0.375, 3 * 36 + 12)
    expect(open(output).bin.subarray(-vectors.length)).toEqual(vectors)
    expect(open(output).root.accessors[4]!.max).toEqual([2, 0, 0])
  })

  it('leaves out-of-range source weights intact and rejects invalid changes and unknown keys', () => {
    const input = modify(sampleVrma(), (root, bin) => {
      bin.writeFloatLE(1.25, 140)
      root.accessors[2]!.max = [1.25, 0, 0]
    })
    expect(readVrma(input).fields[0]!.value).toBe(1.25)
    const output = writeVrma(input, changes)
    expect(readVrma(output).fields[7]!.value).toBe(1.25)
    for (const weight of [-0.01, 1.01, NaN, Infinity]) {
      expect(() => writeVrma(input, new Map([[b, weight]]))).toThrow(/Weight/)
    }
    expect(() => writeVrma(input, new Map([['absent', 1]]))).toThrow(/Unknown/)
  })

  it('rejects malformed or unsupported ranges and ambiguous targets before writing', () => {
    const bytes = sampleVrma()
    expect(() => readVrma(bytes.subarray(0, -1))).toThrow(/length/)
    for (const invalid of [
      modify(bytes, (root) => {
        root.accessors[2]!.count = 4294967295
      }),
      modify(bytes, (root) => {
        root.accessors[2]!.byteOffset = -4
      }),
      modify(bytes, (root) => {
        root.accessors[2]!.byteOffset = 2
      }),
      modify(bytes, (root) => {
        root.bufferViews[2]!.byteLength = 80
      }),
      modify(bytes, (root) => {
        root.bufferViews[2]!.buffer = 1
      }),
      modify(bytes, (root) => {
        root.animations[1]!.samplers[1]!.output = 44
      }),
      modify(bytes, (root) => {
        root.accessors[2]!.componentType = 5121
      }),
      modify(bytes, (root) => {
        root.extensions.VRMC_vrm_animation.specVersion = '2.0'
      }),
      modify(bytes, (root) => {
        root.animations[1]!.channels.push(root.animations[1]!.channels[1]!)
      }),
      modify(bytes, (root) => {
        root.animations[0]!.channels[0]!.target.path = 'translation'
      }),
      modify(bytes, (root) => {
        root.extensions.VRMC_vrm_animation.expressions.custom = { happy: { node: 0 } }
      }),
      modify(bytes, (_, bin) => bin.writeFloatLE(NaN, 176)),
      modify(bytes, (_, bin) => bin.writeFloatLE(1, 12)),
    ]) {
      expect(() => writeVrma(invalid, changes)).toThrow(/VRMA/)
    }
  })
})
