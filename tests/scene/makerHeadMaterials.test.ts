import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { memorySource } from '../../src/io/source'
import { readMakerHeadRig } from '../../src/scene/makerHead'
import { mountMakerHead } from '../../src/scene/makerHeadMount'
import { headMasks, headPose, headSurfaceFixture, selection } from '../assets/headFixture'

const decoder = readFile('src/assets/generated/blocks.wasm').then(createDecoders)

async function load(
  data: ReturnType<typeof headSurfaceFixture>,
  compressed: boolean,
  dependencies = [data.textures, data.materials],
) {
  const { block, texture } = await decoder
  return readMakerHeadRig(
    memorySource(data.head),
    memorySource(headMasks()),
    selection(200),
    block,
    undefined,
    {
      compressed,
      dependencies: dependencies.map((d) => memorySource(d)),
      expand: async (...args) => texture(...args),
    },
  )
}

it('keeps material and image ownership across three files with colliding IDs and names', async () => {
  const data = headSurfaceFixture()
  for (const compressed of [true, false]) {
    const head = await load(data, compressed)
    const nodes = headPose().map((n) => ({ ...n, local: Float32Array.from(n.local) }))
    const mounted = mountMakerHead(head, nodes, 1, 0)
    const surfaces = Array.from(mounted.renderers.values(), (part) => part.materials!)
    expect(surfaces).toHaveLength(3)
    const slot = surfaces[0]![0]!
    for (const entry of surfaces) {
      expect(entry).toHaveLength(1)
      expect(entry[0]).toBe(slot)
    }
    expect(slot.material.name).toBe('Weave')
    expect(slot.material.queue).toBe(3040)
    expect(slot.shader.name).toBe('Example/Fabric')
    expect(slot.images).toHaveLength(3)
    const [external, empty, local] = slot.images
    expect(empty).toBeNull()
    expect(external!.pathId).toBe(local!.pathId)
    expect(external!.objectName).toBe(local!.objectName)
    expect(external!.texture.format).toBe(compressed ? 'bc1' : 'rgba8')
    expect(local!.texture.format).toBe(compressed ? 'bc1' : 'rgba8')
    expect([...external!.texture.pixels.slice(0, 4)]).toEqual(
      compressed ? [224, 7, 0, 0] : [0, 255, 0, 255],
    )
    expect([...local!.texture.pixels.slice(0, 4)]).toEqual(
      compressed ? [0, 248, 0, 0] : [255, 0, 0, 255],
    )
  }
})

it('rejects unresolved or ambiguous dependencies even with an otherwise usable head', async () => {
  for (const [fault, error] of [
    ['owner', 'archive reference'],
    ['missing', 'Missing Maker head texture'],
    ['shader', 'Unresolved Maker head shader'],
    ['class', 'Expected Maker head Texture2D'],
    ['texture', 'Missing Maker head dependency'],
  ] as const)
    await expect(load(headSurfaceFixture(fault), true)).rejects.toThrow(error)
  const data = headSurfaceFixture()
  await expect(load(data, true, [])).rejects.toThrow('Missing Maker head dependency')
  await expect(load(data, true, [data.materials, data.materials])).rejects.toThrow(
    'Ambiguous Maker head dependency',
  )
  await expect(load(data, true, [data.head])).rejects.toThrow('Ambiguous Maker head dependency')
  await expect(load(data, true, Array(9).fill(data.textures))).rejects.toThrow(
    'Too many Maker head dependencies',
  )
})
