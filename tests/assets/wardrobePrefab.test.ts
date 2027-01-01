import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { blobSource, memorySource, type Span } from '../../src/io/source'
import { sceneTransfers } from '../../src/scene/unity'
import { readWardrobePrefab } from '../../src/scene/wardrobePrefab'
import { prefabFixture } from './prefabFixture'
import { parent, child } from './rigFixture'

const { block } = await createDecoders(await readFile('src/assets/generated/blocks.wasm'))
const coat = { ordinal: 0, key: 'items/coat.prefab', pathId: 1n }
const empty = { ordinal: 0, key: 'items/empty.prefab', pathId: 71n }
const read = (data: Uint8Array, selection = coat, name = 'Coat', signal?: AbortSignal) =>
  readWardrobePrefab(memorySource(data), name, selection, block, signal)

it('gathers declared raw component ranges in file order while loading omitted components on demand', async () => {
  const data = prefabFixture()
  const base = blobSource(new Blob([data]), 'test', '1')
  const batches: (readonly Span[])[] = []
  const source = {
    ...base,
    readBatch(ranges: readonly Span[], signal?: AbortSignal) {
      batches.push(ranges)
      return base.readBatch!(ranges, signal)
    },
  }
  const scene = await readWardrobePrefab(source, 'Coat', coat, block)
  expect(batches).toHaveLength(1)
  const spans = batches[0]!
  expect(spans).toHaveLength(7)
  expect(
    spans.every((r, i) => r.length < 4096 && (i === 0 || r.offset > spans[i - 1]!.offset)),
  ).toBe(true)
  const regular = await readWardrobePrefab(memorySource(data, 'test', '1'), 'Coat', coat, block)
  expect(scene).toEqual(regular)
  await expect(
    readWardrobePrefab({ ...base, readBatch: async () => new Uint8Array(1) }, 'Coat', coat, block),
  ).rejects.toThrow('Incomplete')
  const controller = new AbortController()
  await expect(
    readWardrobePrefab(
      {
        ...base,
        readBatch: async (ranges) => {
          const bytes = await base.readBatch!(ranges)
          controller.abort()
          return bytes
        },
      },
      'Coat',
      coat,
      block,
      controller.signal,
    ),
  ).rejects.toMatchObject({ name: 'AbortError' })
})

it('keeps only the exported hierarchy including inactive nodes, disabled renderers and original slots', async () => {
  const data = prefabFixture()
  const scene = await read(data)
  const { hierarchy, parts } = scene
  expect(hierarchy.roots).toEqual([parent])
  expect([...hierarchy.nodes.keys()]).toEqual([parent, child])
  expect(hierarchy.nodes.get(parent)).toMatchObject({
    name: 'Main',
    layer: 7,
    activeSelf: false,
    activeInHierarchy: false,
  })
  expect(hierarchy.nodes.get(child)).toMatchObject({
    name: 'Trim',
    layer: 3,
    activeSelf: true,
    activeInHierarchy: false,
    components: [{ pathId: child }, null, { classId: 23 }, { classId: 33 }],
  })
  expect(parts).toMatchObject([
    { kind: 'skinned', enabled: true, rig: { bones: [child, parent] }, slots: [0, 1] },
    { kind: 'skinned', enabled: true, rig: { bones: [parent, child] }, slots: [0, 1] },
    {
      kind: 'rigid',
      enabled: false,
      mesh: { pathId: 45n, vertexCount: 5 },
      rig: { filterId: 33n, rendererId: 23n, materials: [null, 21n], transformId: child },
    },
  ])
  const rigid = parts[2]!
  expect(rigid.mesh.weights).toHaveLength(0)
  expect(rigid.rig.rendererWorld[12]).toBe(1)
  expect([...rigid.rig.rendererWorld.slice(12)]).toEqual([1, 1, 1, 1])
  const transfers = sceneTransfers(scene)
  for (const part of parts) {
    expect(transfers).toContain(part.rig.rendererWorld.buffer)
    expect(transfers).toContain(part.mesh.positions.buffer)
  }
  const copy = structuredClone(scene, { transfer: transfers })
  expect([...copy.materials.keys()]).toEqual([21n])
  expect([...copy.shaders.keys()]).toEqual([48n])
  expect(copy.materials.get(21n)).toMatchObject({
    name: 'Weave',
    queue: 3040,
    shader: { pathId: 48n },
  })
  expect(copy.shaders.get(48n)?.name).toBe('Example/Fabric')
  expect(copy.parts[2]?.mesh.positions).toHaveLength(15)
  expect(rigid.mesh.positions).toHaveLength(0)
  const emptyScene = await read(data, empty, 'empty')
  expect(emptyScene.materials.size).toBe(0)
  expect(emptyScene.shaders.size).toBe(0)
  expect(emptyScene.parts).toHaveLength(0)
  expect([...emptyScene.hierarchy.nodes.keys()]).toEqual([72n])
})

it('does not inspect materials of a different prefab in the same file', async () => {
  const data = prefabFixture('shader')
  await expect(read(data)).rejects.toThrow('Wrong Shader')
  expect((await read(data, empty, 'empty')).materials.size).toBe(0)
})

it('validates roots, bones and component ownership without reading another broken root', async () => {
  for (const [fault, error] of [
    ['brokenChild', /parent/],
    ['filter', /MeshFilter/],
    ['owner', /owner/],
    ['component', /Shared/],
    ['bone', /outside/],
    ['streams', /additional/],
    ['layer', /layer/],
    ['flag', /flag/],
  ] as const) {
    await expect(read(prefabFixture(fault))).rejects.toThrow(error)
  }
  const unrelated = prefabFixture('other')
  expect((await read(unrelated)).parts).toHaveLength(3)
  await expect(read(unrelated, empty, 'empty')).rejects.toThrow('parent')
  await expect(read(unrelated, empty)).rejects.toThrow('Missing')
  await expect(read(unrelated, { ...coat, ordinal: 1 })).rejects.toThrow('changed')
  await expect(read(unrelated, coat, 'Coat', AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
})
