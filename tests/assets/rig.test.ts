import { expect, test } from 'vitest'
import { createRigReader, poseRig, readRig } from '../../src/assets/rig'
import { readSerializedFile } from '../../src/assets/serialized'
import { assertOrigin, byteSource, memorySource } from '../../src/io/source'
import { child, parent, renderer, rigFixture, second } from './rigFixture'

async function open(bytes: Uint8Array) {
  const source = memorySource(bytes)
  const file = await readSerializedFile(source)
  return { source, file, reader: createRigReader(source, file) }
}

test.each([true, false])(
  'v17 type tree, local pointers and signed TRS, little endian = %s',
  async (little) => {
    const { source, file } = await open(rigFixture(little).bytes)
    const rig = await readRig(source, file, renderer)
    assertOrigin(source, rig.origin)
    expect(rig).toMatchObject({
      rendererId: renderer,
      gameObjectId: 1n,
      transformId: parent,
      meshId: 43n,
      rootBone: parent,
    })
    expect(rig.bones).toEqual([child, null, parent, child])
    expect(rig.materials).toEqual([21n, null])
    expect([...rig.blendShapeWeights]).toEqual([-8, 152])
    expect(rig.savedBounds).toBeNull()
    expect([...rig.nodes.keys()]).toEqual([parent, child])
    expect(rig.nodes.get(child)).toEqual({
      id: child,
      gameObjectId: 2n,
      name: 'Joint \u2605',
      parent,
      children: [],
      position: [1, 2, -1],
      rotation: [0, 0, 1, 0],
      scale: [1, 0.5, 2],
    })
    expect(rig.nodes.get(parent)?.children).toEqual([child])
    const mounted = [2, 0, 0, 0, 0, 3, 0, 0, 0, 0, -4, 0, 4, 1, -1, 1]
    const joint = [-2, 0, 0, 0, 0, -1.5, 0, 0, 0, 0, -8, 0, 6, 7, 3, 1]
    // Ignore the sign of a floating-point zero.
    expect([...rig.rendererWorld].map((x) => x + 0)).toEqual(mounted)
    expect([...rig.world].map((x) => x + 0)).toEqual([
      ...joint,
      ...new Float32Array(16),
      ...mounted,
      ...joint,
    ])
  },
)

test.each([true, false])(
  'whole hierarchy includes unweighted controls, little endian = %s',
  async (little) => {
    const { bytes, skin } = rigFixture(little)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
    view.setBigInt64(skin + 36, parent, little)
    view.setBigInt64(skin + 72, parent, little)
    const { source, reader } = await open(bytes)
    const mounted = await reader.read(renderer)
    expect([...mounted.nodes.keys()]).toEqual([parent])
    const hierarchy = await reader.hierarchy()
    assertOrigin(source, hierarchy.origin)
    expect(hierarchy.roots).toEqual([parent])
    expect([...hierarchy.nodes.keys()]).toEqual([parent, child])
    expect(hierarchy.nodes.get(parent)).toBe(mounted.nodes.get(parent))
    expect(hierarchy.nodes.get(child)?.parent).toBe(parent)
    expect(hierarchy.nodes.get(child)?.name).toBe(hierarchy.nodes.get(parent)?.name)
    expect((await reader.read(second)).nodes.get(child)).toBe(hierarchy.nodes.get(child))
  },
)

test.each([true, false])(
  'reads saved skin bounds independently of pose, little endian = %s',
  async (little) => {
    const { reader } = await open(rigFixture(little, true).bytes)
    const rig = await reader.read(renderer)
    expect(rig.savedBounds).toEqual({
      box: { center: [-1, 0, 3.5], extent: [0, 1, 2] },
      reason: null,
      dirty: false,
      updateWhenOffscreen: true,
    })
    expect(poseRig(rig, new Map([[child, [0, 0, 0, 1]]])).savedBounds).toBe(rig.savedBounds)
    expect((await reader.read(second)).savedBounds).toEqual({
      box: null,
      reason: 'nan',
      bits: Array.from({ length: 6 }, (_, i) => 0xffc00000 + i),
      dirty: true,
      updateWhenOffscreen: false,
    })
  },
)

test.each([true, false])(
  'keeps negative extents out of usable volumes, little endian = %s',
  async (little) => {
    const { bytes, box } = rigFixture(little, true)
    new DataView(bytes.buffer, bytes.byteOffset, bytes.length).setFloat32(box + 16, -1, little)
    const { reader } = await open(bytes)
    const rig = await reader.read(renderer)
    expect(rig.bones).toEqual([child, null, parent, child])
    expect(rig.savedBounds).toEqual({
      box: null,
      reason: 'negative',
      bits: [0xbf800000, 0, 0x40600000, 0xbf800000, 0x3f800000, 0x40000000],
      dirty: false,
      updateWhenOffscreen: true,
    })
  },
)

test('rejects bad renderer bounds and flags without applying them to the rig', async () => {
  for (const [offset, value] of [
    [4, NaN],
    [8, Infinity],
    [16, -Infinity],
  ] as const) {
    const { bytes, box } = rigFixture(true, true)
    bytes.writeFloatLE(value, box + offset)
    await expect((await open(bytes)).reader.read(renderer)).rejects.toThrow('m_AABB')
  }
  for (const offset of [0, 28]) {
    const { bytes, box } = rigFixture(true, true)
    bytes[box + offset] = 2
    await expect((await open(bytes)).reader.read(renderer)).rejects.toThrow('Invalid flag')
  }
  const { bytes } = rigFixture(true, true)
  const { source, file } = await open(bytes)
  const types = file.types.map((t) => ({
    ...t,
    nodes: t.nodes?.map((n) => (n.name === 'm_Center' ? { ...n, name: 'm_Extent' } : n)) ?? null,
  }))
  await expect(readRig(source, { ...file, types }, renderer)).rejects.toThrow('bounds layout')
  const missing = file.types.map((t) => ({
    ...t,
    nodes: t.nodes?.map((n) => (n.name === 'm_DirtyAABB' ? { ...n, name: 'other' } : n)) ?? null,
  }))
  await expect(readRig(source, { ...file, types: missing }, renderer)).rejects.toThrow(
    'm_DirtyAABB',
  )
})

test('whole hierarchy rejects contradictory parents, missing reverse links and detached cycles', async () => {
  const { root, joint } = rigFixture()
  const cases: readonly [(bytes: Buffer) => void, RegExp][] = [
    [(b) => b.writeBigInt64LE(0n, joint + 60), /Mismatched parent/],
    [(b) => b.writeBigInt64LE(child, root + 72), /does not list/],
    [
      (b) => {
        b.writeBigInt64LE(parent, root + 60)
        b.writeBigInt64LE(parent, root + 72)
        b.writeBigInt64LE(0n, joint + 60)
      },
      /parent cycle/,
    ],
  ]
  for (const [mutate, reason] of cases) {
    const { bytes } = rigFixture()
    mutate(bytes)
    await expect((await open(bytes)).reader.hierarchy()).rejects.toThrow(reason)
  }
})

test('abort a hierarchy after its first node, then reopen and recheck the cached source', async () => {
  const { source, file } = await open(rigFixture().bytes)
  const controller = new AbortController()
  let reads = 0
  const stream = byteSource(source, async (range) => {
    if (++reads === 3) controller.abort(new Error('Cancelled'))
    return { origin: range, bytes: await source.read(range.offset, range.length) }
  })
  const current = { ...stream }
  const reader = createRigReader(current, file)
  await expect(reader.hierarchy(controller.signal)).rejects.toThrow('Cancelled')
  expect(reads).toBe(3)
  expect((await reader.hierarchy()).nodes.size).toBe(2)
  current.version = 'new'
  await expect(reader.hierarchy()).rejects.toThrow(/Source version/)
})

test('reuse the same Transform but keep per-renderer order, material, mesh and output buffers', async () => {
  const { reader } = await open(rigFixture().bytes)
  const a = await reader.read(renderer)
  const b = await reader.read(second)
  expect(a.nodes.get(child)).toBe(b.nodes.get(child))
  expect(a.nodes.get(parent)).toBe(b.nodes.get(parent))
  expect(b.bones).toEqual([parent, child])
  expect(b.meshId).toBe(44n)
  expect(b.rootBone).toBeNull()
  expect(b.materials).toEqual([21n])
  expect(b.blendShapeWeights.length).toBe(0)
  expect(b.world.slice(0, 16)).toEqual(a.rendererWorld)
  expect(b.world.slice(16)).toEqual(a.world.slice(0, 16))
  a.world.fill(0)
  a.rendererWorld.fill(0)
  expect((await reader.read(second)).world).toEqual(b.world)
  expect(b.world[0]).toBe(2)
})

test('absolute rotations address IDs despite duplicate names and propagate to every descendant slot', async () => {
  const { reader } = await open(rigFixture().bytes)
  const a = await reader.read(renderer)
  const edited = poseRig(
    structuredClone(a),
    new Map([[parent, [0, 0, Math.SQRT1_2, Math.SQRT1_2]]]),
  )
  expect([...edited.world.slice(12, 15)]).toEqual([-2, 3, 3])
  expect(edited.world[1]).toBe(-2)
  expect(edited.world[4]).toBe(1.5)
  expect(edited.world.slice(0, 16)).toEqual(edited.world.slice(48, 64))
  expect(edited.nodes.get(child)?.rotation).toEqual([0, 0, 1, 0])
  expect(edited.rendererWorld[1]).toBe(2)
  expect(edited.rendererWorld[4]).toBe(-3)
  expect(a.nodes.get(parent)?.rotation).toEqual([0, 0, 0, 1])
  expect(a.world[12]).toBe(6)
  expect(poseRig(edited, new Map([[parent, Float32Array.of(0, 0, 0, 1)]])).world).toEqual(a.world)
  expect(() => poseRig(a, new Map([[55n, [0, 0, 0, 1]]]))).toThrow(/Unknown rotation target/)
  for (const q of [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [0, 0, 0],
    [NaN, 0, 0, 1],
  ]) {
    expect(() => poseRig(a, new Map([[child, q]]))).toThrow(/quaternion/)
  }
})

test('source identity, class and type trees are checked even for cached reads', async () => {
  const { bytes } = rigFixture()
  const { reader, source, file } = await open(bytes)
  await reader.read(renderer)
  await expect(reader.read(parent)).rejects.toThrow(/SkinnedMeshRenderer/)
  await expect(readRig(memorySource(bytes), file, renderer)).rejects.toThrow(/Source version/)
  await expect(readRig(source, { ...file, hasTypeTree: false }, renderer)).rejects.toThrow(/v17/)
  const types = file.types.map((type) => ({
    ...type,
    nodes: type.nodes?.map((n) => (n.name === 'w' ? { ...n, name: 'x' } : n)) ?? null,
  }))
  await expect(readRig(source, { ...file, types }, renderer)).rejects.toThrow(/Quaternionf layout/)
  const moved = { ...source }
  const scoped = createRigReader(moved, file)
  await scoped.read(renderer)
  moved.version = 'different'
  await expect(scoped.read(second)).rejects.toThrow(/Source version/)
})

test('abort during traversal never publishes a partial rig or poisons future reads', async () => {
  const { source, file } = await open(rigFixture().bytes)
  const controller = new AbortController()
  let reads = 0
  const stream = byteSource(source, async (range) => {
    if (++reads === 3) controller.abort(new Error('Cancelled'))
    return { origin: range, bytes: await source.read(range.offset, range.length) }
  })
  const reader = createRigReader(stream, file)
  await expect(reader.read(renderer, controller.signal)).rejects.toThrow('Cancelled')
  expect(reads).toBe(3)
  expect((await reader.read(renderer)).world[12]).toBe(6)
  await expect(reader.read(renderer, controller.signal)).rejects.toThrow('Cancelled')
})

test('reject invalid links, malformed lengths, cycles and non-finite fields without name fallback', async () => {
  const { go, root, joint, skin } = rigFixture()
  const cases: readonly [(b: Buffer) => void, RegExp][] = [
    [(b) => b.writeInt32LE(1, skin + 32), /local pointer/],
    [(b) => b.writeBigInt64LE(995n, skin + 36), /Missing Transform/],
    [(b) => b.writeBigInt64LE(43n, skin + 36), /Expected Transform/],
    [(b) => b.writeBigInt64LE(0n, skin + 20), /Null Mesh/],
    [(b) => b.writeBigInt64LE(43n, skin + 88), /Expected Material/],
    [(b) => b.writeBigInt64LE(child, root + 72), /cycle/],
    [(b) => b.writeBigInt64LE(parent, root + 60), /does not list/],
    [(b) => b.writeBigInt64LE(1n, joint + 4), /Mismatched GameObject/],
    [(b) => b.writeBigInt64LE(0n, go + 8), /Renderer missing/],
    [(b) => b.writeBigInt64LE(child, go + 8), /Multiple Transforms/],
    [(b) => b.writeUInt8(0xff, go + 44), /UTF-8/],
    [(b) => b.writeInt32LE(-1, skin + 28), /array size/],
    [(b) => b.writeInt32LE(65537, skin + 28), /array size/],
    [(b) => b.writeInt32LE(500, skin + 28), /field length/],
    [(b) => b.writeFloatLE(NaN, skin + 112), /Non-finite/],
    [(b) => b.writeFloatLE(Infinity, root + 12), /Non-finite/],
    [(b) => b.writeFloatLE(0, root + 48), /quaternion/],
    [(b) => b.writeFloatLE(3e38, root + 28), /World matrix overflow/],
  ]
  for (const [mutate, reason] of cases) {
    const { bytes } = rigFixture()
    mutate(bytes)
    const { reader } = await open(bytes)
    await expect(reader.read(renderer)).rejects.toThrow(reason)
  }
})
