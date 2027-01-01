import { describe, expect, it } from 'vitest'
import { readMesh } from '../../src/assets/mesh'
import { readObjectLinks } from '../../src/assets/objectLinks'
import { readSerializedFile } from '../../src/assets/serialized'
import { byteSource, maxWindow, memorySource } from '../../src/io/source'
import { meshFixture, meshId } from './meshFixture'

type Fixture = ReturnType<typeof meshFixture>

async function load({ bytes }: Fixture) {
  const source = memorySource(bytes)
  return readMesh(source, await readSerializedFile(source), meshId)
}

describe('Mesh v8 with an embedded v17 type tree', () => {
  it('decodes mixed binary16 UVs and tangents with exact strides and finite components', async () => {
    for (const split of [true, false]) {
      const fixture = meshFixture({ half: true, colors: false, split })
      const m = await load(fixture)
      expect([...m.uv[0]!.slice(-4)]).toEqual([3 * 2 ** -24, 0.5, 4 * 2 ** -24, 0.5])
      expect([...m.uv[1]!.slice(-2)]).toEqual([-1, 4])
      expect([...m.tangents.slice(-4)]).toEqual([1, -0, 65504, -1])
      for (const bits of [0x7c00, 0xfc00, 0x7e01]) {
        fixture.bytes.writeUInt16LE(bits, fixture.vertices + 24)
        await expect(load(fixture)).rejects.toThrow('Non-finite component')
      }
    }
  })

  it('keeps both streams in source space, including UV data beyond the current mask', async () => {
    const { bytes, body } = meshFixture()
    const source = memorySource(bytes)
    const file = await readSerializedFile(source)
    const links = await readObjectLinks(source, file, meshId)
    const m = await readMesh(source, file, meshId)
    expect(links.name).toBe('Fan \u2726')
    expect(m.name).toBe(links.name)
    expect(m.pathId).toBe(meshId)
    expect(m.range).toMatchObject({ offset: body, length: bytes.length - body })
    expect(m.vertexCount).toBe(5)
    expect(m.currentChannels).toBe(143)
    expect(m.channels[4]).toEqual({ stream: 1, offset: 12, format: 0, dimension: 2 })
    expect(Array.from(m.positions)).toEqual([0, -2, 1, 1, -2, 1, 2, -2, 1, 3, -2, 1, 4, -2, 1])
    expect(Array.from(m.normals.slice(-3))).toEqual([0, 1, 0])
    expect(Array.from(m.tangents.slice(-4))).toEqual([1, 0, 0, -1])
    expect(Array.from(m.colors!.slice(-4))).toEqual([4, 2, 127, 254])
    expect(m.uv).toEqual([
      new Float32Array([0, 0.5, 1, 0.5, 2, 0.5, 3, 0.5, 4, 0.5]),
      new Float32Array([-1, 0, -1, 1, -1, 2, -1, 3, -1, 4]),
      null,
      null,
    ])
    expect(m.indices).toEqual(new Uint16Array([0, 1, 2, 2, 4, 3]))
    expect(m.submeshes).toMatchObject([
      { firstIndex: 0, indexCount: 3, topology: 0, firstVertex: 0, vertexCount: 3 },
      { firstIndex: 3, indexCount: 3, topology: 0, firstVertex: 2, vertexCount: 3 },
    ])
    expect(m.bounds).toEqual({ center: [0, 0, 0], extent: [4, 2, 1] })
  })

  it('uses the original four skin slots, transposes each inverse bind and retains signed weights', async () => {
    const m = await load(meshFixture())
    expect(m.inverseBind).toEqual(
      new Float32Array([
        1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 3, 1, 2, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -4, 1,
        2, 1,
      ]),
    )
    expect(m.boneNameHashes).toEqual(new Uint32Array([0xf0000000, 7, 123]))
    expect(m.rootBoneNameHash).toBe(0xc0000001)
    for (let i = 0; i < 5; i++) {
      expect(Array.from(m.weights.slice(i * 4, i * 4 + 4))).toEqual([1.25, -0.25, 0, -0])
      expect(Array.from(m.joints.slice(i * 4, i * 4 + 4))).toEqual([0, 1, -1, 1000])
    }
  })

  it('supports absent color and skin data without inventing default values', async () => {
    const m = await load(meshFixture({ colors: false, skin: false }))
    expect(m.weights).toHaveLength(0)
    expect(m.joints).toHaveLength(0)
    expect(m.inverseBind).toHaveLength(0)
    expect(m.colors).toBeNull()
    expect(m.uv[1]!.at(-1)).toBe(4)
  })

  it('keeps empty frames, multi-frame channels, sparse indices and per-attribute deltas', async () => {
    const { blendShapes: b } = await load(meshFixture())
    expect(b.channels).toEqual([
      { name: 'Open', nameHash: 0x11000001, frameIndex: 0, frameCount: 2 },
      { name: 'Fold', nameHash: 0xf0000002, frameIndex: 2, frameCount: 1 },
    ])
    expect(b.frames).toEqual([
      { firstVertex: 3, vertexCount: 0, hasNormals: false, hasTangents: false },
      { firstVertex: 0, vertexCount: 2, hasNormals: true, hasTangents: true },
      { firstVertex: 2, vertexCount: 1, hasNormals: true, hasTangents: false },
    ])
    expect(Array.from(b.fullWeights)).toEqual([25, 75, 100])
    expect(Array.from(b.indices)).toEqual([1, 4, 0])
    expect(Array.from(b.positions)).toEqual([1, 0, 1, 4, 0, 1, 0, 0, 1])
    expect(Array.from(b.normals)).toEqual([0, 1, 2, 0, 4, 2, 0, 0, 2])
    expect(Array.from(b.tangents)).toEqual([0, 3, 1, 0, 3, 4, 0, 3, 0])
  })

  it('reads static interleaved vertices with no final padding', async () => {
    for (const colors of [true, false]) {
      const m = await load(meshFixture({ skin: false, split: false, colors }))
      const split = await load(meshFixture({ skin: false, colors }))
      expect(m.positions).toEqual(split.positions)
      expect(m.normals).toEqual(split.normals)
      expect(m.tangents).toEqual(split.tangents)
      expect(m.colors).toEqual(split.colors)
      expect(m.uv).toEqual(split.uv)
    }
  })

  it('retains the serialized frame order even when ranges run backwards', async () => {
    const f = meshFixture()
    const start = f.frames + 12
    const second = f.bytes.slice(start, start + 12)
    const temp = Buffer.from(second)
    second.set(f.bytes.subarray(start + 12, start + 24))
    f.bytes.set(temp, start + 12)
    const { blendShapes } = await load(f)
    expect(blendShapes.frames.map((frame) => frame.firstVertex)).toEqual([3, 2, 0])
    expect(Array.from(blendShapes.indices)).toEqual([1, 4, 0])
  })

  const errors: [string, (fixture: Fixture) => void, RegExp][] = [
    ['overlapping frame', (f) => f.bytes.writeUInt32LE(1, f.frames + 24), /sparse range/],
    ['overlapping triangles', (f) => f.bytes.writeUInt32LE(0, f.submesh + 44), /triangle range/],
    ['invalid mask', (f) => f.bytes.writeUInt32LE(0x10ff, f.mask), /channel mask/],
    ['non-finite tangent', (f) => f.bytes.writeFloatLE(NaN, f.vertices + 24), /Non-finite/],
    ['class', (f) => f.bytes.writeUInt32LE(42, f.classAt), /Expected Mesh class/],
    ['Unity version', (f) => f.bytes.write('5.5.', 20), /version or byte order/],
    ['Mesh version', (f) => f.bytes.writeUInt16LE(9, f.root), /layout at node 0/],
    ['field type', (f) => f.bytes.write('e99', f.bytes.indexOf('e13\0')), /expected float e13/],
    ['alignment flag', (f) => f.bytes.writeUInt32LE(0, f.root + 2 * 24 + 20), /layout at node 2/],
    ['name', (f) => f.bytes.writeUInt8(255, f.body + 4), /UTF-8/],
    ['submesh topology', (f) => f.bytes.writeUInt32LE(2, f.submesh + 8), /Unsupported topology/],
    ['misaligned index range', (f) => f.bytes.writeUInt32LE(5, f.submesh + 44), /triangle range/],
    ['submesh bounds', (f) => f.bytes.writeUInt32LE(7, f.submesh + 16), /vertex range exceeds/],
    [
      'sparse allocation',
      (f) => f.bytes.writeUInt32LE(0x7fffffff, f.shapes),
      /blend shape vertex count/,
    ],
    ['sparse vertex number', (f) => f.bytes.writeUInt32LE(5, f.shapes + 40), /sparse vertex index/],
    [
      'duplicate sparse vertex',
      (f) => f.bytes.writeUInt32LE(1, f.shapes + 80),
      /sparse vertex index/,
    ],
    ['empty frame past end', (f) => f.bytes.writeUInt32LE(4, f.frames), /sparse range/],
    ['invalid frame flag', (f) => f.bytes.writeUInt8(2, f.frames + 8), /boolean/],
    ['negative frame offset', (f) => f.bytes.writeInt32LE(-1, f.channel + 4), /frame range/],
    [
      'inconsistent full weights',
      (f) => f.bytes.writeUInt32LE(1, f.full),
      /blend shape frame count/,
    ],
    ['infinite matrix', (f) => f.bytes.writeFloatLE(Infinity, f.matrices), /Non-finite/],
    ['compression', (f) => f.bytes.writeUInt8(1, f.flags), /Mesh compression/],
    ['index buffer', (f) => f.bytes.writeUInt32LE(11, f.indexSize), /16-bit index buffer/],
    ['index in adjacent submesh', (f) => f.bytes.writeUInt16LE(1, f.indices + 6), /Index outside/],
    [
      'weighted negative joint',
      (f) => f.bytes.writeInt32LE(-1, f.influences + 20),
      /weighted bone slot -1/,
    ],
    [
      'weighted high joint',
      (f) => f.bytes.writeInt32LE(2, f.influences + 16),
      /weighted bone slot 2/,
    ],
    ['non-finite weight', (f) => f.bytes.writeFloatLE(NaN, f.influences), /Non-finite/],
    ['vertex count', (f) => f.bytes.writeUInt32LE(0xffffffff, f.mask + 4), /vertex count/],
    ['overlapping channel', (f) => f.bytes.writeUInt8(4, f.descriptors + 5), /stream or offset/],
    [
      'unsupported channel type',
      (f) => f.bytes.writeUInt8(1, f.descriptors + 2),
      /format or dimension/,
    ],
    ['missing channel', (f) => f.bytes.writeUInt8(0, f.descriptors + 3), /Missing vertex channel/],
    ['vertex data size', (f) => f.bytes.writeUInt32LE(200, f.dataSize), /vertex buffer length/],
    ['non-finite position', (f) => f.bytes.writeFloatLE(NaN, f.vertices), /Non-finite/],
    ['packed payload', (f) => f.bytes.writeUInt32LE(1, f.packed), /compressed field/],
    [
      'truncated object',
      (f) => f.bytes.writeUInt32LE(f.bytes.length - f.body - 1, f.sizeAt),
      /Truncated/,
    ],
  ]
  it.each(errors)('rejects invalid %s', async (_, edit, reason) => {
    const f = meshFixture()
    edit(f)
    await expect(load(f)).rejects.toThrow(reason)
  })

  it('rejects absent trees, stale origins and unsupported byte order before reading geometry', async () => {
    const { bytes } = meshFixture()
    const source = memorySource(bytes)
    const file = await readSerializedFile(source)
    const reader = byteSource(source, async () => {
      throw new Error('Unexpected read')
    })
    await expect(readMesh(reader, { ...file, hasTypeTree: false }, meshId)).rejects.toThrow(
      /type tree/,
    )
    await expect(readMesh(reader, { ...file, littleEndian: false }, meshId)).rejects.toThrow(
      /byte order/,
    )
    await expect(readMesh(memorySource(bytes), file, meshId)).rejects.toThrow(/version changed/)
    await expect(readMesh(reader, file, 1n)).rejects.toThrow(/Missing object/)
  })

  it('refuses oversized objects before allocating or requesting the body', async () => {
    const { bytes, body, sizeAt } = meshFixture()
    const size = body + maxWindow + 1
    bytes.writeUInt32BE(size, 4)
    bytes.writeUInt32LE(size - body, sizeAt)
    const source = byteSource({ token: 'large', version: '1', size }, async (origin) => {
      if (origin.offset + origin.length > body) throw new Error('Unexpected body read')
      return {
        origin,
        bytes: Uint8Array.from(bytes.subarray(origin.offset, origin.offset + origin.length)),
      }
    })
    await expect(readMesh(source, await readSerializedFile(source), meshId)).rejects.toThrow(
      /excessive Mesh/,
    )
  })

  it('observes cancellation before reading, in the provider and while decoding in memory', async () => {
    const { bytes } = meshFixture({ triangles: 23000 })
    const source = memorySource(bytes)
    const file = await readSerializedFile(source)
    await expect(readMesh(source, file, meshId, AbortSignal.abort())).rejects.toMatchObject({
      name: 'AbortError',
    })
    const controller = new AbortController()
    const reader = byteSource(source, async (origin) => {
      controller.abort()
      return { origin, bytes: await source.read(origin.offset, origin.length) }
    })
    await expect(readMesh(reader, file, meshId, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
    const during = new AbortController()
    setTimeout(() => during.abort(), 0)
    await expect(readMesh(source, file, meshId, during.signal)).rejects.toMatchObject({
      name: 'AbortError',
    })
  })
})
