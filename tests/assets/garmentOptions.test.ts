import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { readWardrobe } from '../../src/formats/kk/wardrobe'
import { memorySource } from '../../src/io/source'
import { readWardrobePrefab } from '../../src/scene/wardrobePrefab'
import { bindMakerWardrobe } from '../../src/scene/wardrobeBinding'
import { controllerFixture, controllerId } from './wardrobeControllerFixture'
import { wardrobeCard } from '../fixtures/wardrobe'

const { block } = await createDecoders(await readFile('src/assets/generated/blocks.wasm'))
const coat = { ordinal: 0, key: 'items/coat.prefab', pathId: 1n }
const read = async (layout: 'options' | 'sleeves') => {
  const scene = await readWardrobePrefab(
    memorySource(controllerFixture({ layout, enabled: 0 }, { layout: 'accessory' })),
    'Coat',
    coat,
    block,
  )
  const { outfits } = await readWardrobe(memorySource(wardrobeCard()), 'card')
  return {
    scene,
    ...bindMakerWardrobe(scene),
    clothes: outfits[0]!.clothes,
    legacy: outfits[1]!.clothes,
  }
}

it('applies garment options and both independent underwear overrides without mutating the prefab', async () => {
  const { options, scene, clothes, legacy } = await read('options')
  const a = options(controllerId, clothes, 0)
  const b = options(controllerId, clothes, 2)
  const c = options(controllerId, clothes, 3)
  expect(a.nodes.get(1n)).toMatchObject({
    activeSelf: true,
    activeInHierarchy: true,
    writer: 'objOpt02',
  })
  expect(a.nodes.get(2n)).toMatchObject({
    activeSelf: true,
    activeInHierarchy: true,
    writer: 'objOpt02',
  })
  expect(a.parts).toEqual(scene.parts.slice(0, 2))
  expect(b.nodes.get(1n)?.activeSelf).toBe(false)
  expect(b.parts).toHaveLength(0)
  expect(c.nodes).toEqual(a.nodes)
  expect(options(controllerId, legacy, 5).parts).toEqual(a.parts)
  expect(scene.hierarchy.nodes.get(scene.hierarchy.roots[0]!)?.activeSelf).toBe(false)
  expect(options(controllerId, clothes, 2).nodes).toEqual(b.nodes)
  expect(a.parts[0]).toBe(scene.parts[0])
})

it('uses the top sleeve groups after the option writes and preserves local state under an inactive parent', async () => {
  const { options, scene, clothes } = await read('sleeves')
  for (const s of [-1, 0, 1, 2, 3]) {
    const request = { ...clothes, parts: clothes.parts.map((p) => ({ ...p, sleevesType: s })) }
    const top = options(controllerId, request, 0)
    expect(top.nodes.get(1n)).toMatchObject({ activeSelf: s === 2, writer: 'objSleeves03' })
    expect(top.nodes.get(2n)).toMatchObject({ activeInHierarchy: s === 2, writer: 'objSleeves03' })
    expect(top.parts).toEqual(s === 2 ? scene.parts.slice(0, 2) : [])
    expect(options(controllerId, request, 1).parts).toEqual(scene.parts.slice(0, 2))
  }
  const input = await readWardrobePrefab(
    memorySource(controllerFixture({ layout: 'options', secondOption: [1n] })),
    'Coat',
    coat,
    block,
  )
  const untouched = input.hierarchy.nodes.get(input.hierarchy.roots[0]!)!
  expect(untouched.activeSelf).toBe(false)
  const { nodes } = bindMakerWardrobe(input).options(controllerId, clothes, 2)
  expect(nodes.get(1n)).toMatchObject({ activeSelf: false, writer: 'objOpt02' })
  expect(nodes.get(2n)).toMatchObject({
    activeSelf: true,
    activeInHierarchy: false,
    writer: 'objOpt01',
  })
})

it('rejects invalid slots and unbound controller identifiers', async () => {
  const { options, clothes } = await read('options')
  for (const k of [-1, 9, 0.5]) expect(() => options(controllerId, clothes, k)).toThrow('slot')
  for (const id of [1n, controllerId - 1n])
    expect(() => options(id, clothes, 0)).toThrow('controller')
})
it('preserves untouched sleeve writes on reuse and restores original flags in a new instance', async () => {
  const { clothes, legacy } = await read('sleeves')
  const scene = await readWardrobePrefab(
    memorySource(controllerFixture({ layout: 'sleeves', separateSleeves: true, secondOption: [] })),
    'Coat',
    coat,
    block,
  )
  const { options } = bindMakerWardrobe(scene)
  const top = options(controllerId, legacy, 0)
  expect(top.nodes.get(1n)?.activeSelf).toBe(true)
  expect(top.nodes.get(2n)?.activeSelf).toBe(false)
  const next = top.update(clothes, 1)
  expect(next.nodes).toEqual(top.nodes)
  expect(next.parts).toHaveLength(2)
  const fresh = options(controllerId, clothes, 1)
  expect(fresh.nodes.get(1n)?.activeSelf).toBe(false)
  expect(fresh.nodes.get(2n)?.activeSelf).toBe(true)
  expect(fresh.parts).toHaveLength(0)
  const restored = next.update(clothes, 0)
  expect(restored.nodes.get(1n)?.activeSelf).toBe(false)
  expect(restored.nodes.get(2n)?.activeSelf).toBe(true)
  expect(top.nodes.get(1n)?.activeSelf).toBe(true)
})
