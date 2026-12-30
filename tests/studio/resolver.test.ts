import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { readSceneAnimation } from '../../src/document/scene'
import { writeStudio, readPlugin } from '../../src/formats/studio/extension'
import { readStudio } from '../../src/formats/studio'
import { studioReferences, studioResolverPlugin } from '../../src/formats/studio/resolver'
import { snapshot } from '../../src/io/patch'
import { blobSource } from '../../src/io/source'
import { sampleStudioWithFolders } from '../fixtures/studio'

const mod = {
  ModID: 'test.props',
  Slot: 507,
  LocalSlot: 100045678,
  SceneDicKey: 12,
  SceneObjectOrder: 0,
  ResolveItem: false,
  Group: 0,
  Category: 0,
}
const instance = { group: 15, category: 26, number: 507, speed: 0.375 }
async function load(value: Uint8Array) {
  const data = sampleStudioWithFolders([], instance)
  const copy = await writeStudio(snapshot(new Blob([data])), {
    plugin: { name: studioResolverPlugin, value },
  })
  const source = blobSource(copy)
  const scene = await readStudio(source)
  expect(await readPlugin(source, scene, studioResolverPlugin)).toEqual(value)
  return readSceneAnimation(source)
}

it('keeps object keys, original slots and runtime slots distinct across nested binary records', async () => {
  const light = { ...mod, SceneDicKey: 17, SceneObjectOrder: 0 }
  const value = encode([
    0,
    {
      other: [1, encode(mod)],
      itemInfo: [encode(light), encode({ ...mod, unknown: new Uint8Array(300) })],
    },
  ])
  const animation = await load(value)
  expect(animation.itemIndex.get(12)).toEqual(instance)
  expect(animation.references?.size).toBe(2)
  expect(animation.references?.get(12)).toEqual({
    guid: 'test.props',
    slot: 507,
    localSlot: 100045678,
    key: 12,
    order: 0,
    resolveItem: false,
    group: 0,
    category: 0,
  })
  expect(animation.references?.get(17)?.order).toBe(0)
  expect(studioReferences(encode(null)).size).toBe(0)
  expect(studioReferences(encode([0, { patternInfo: [1] }])).size).toBe(0)
})

it('preserves unreadable resolver data separately from a scene with no mod references', async () => {
  for (const value of [
    encode([1, { itemInfo: [] }]),
    encode([0, { itemInfo: [mod] }]),
    encode([0, { itemInfo: [encode(mod), encode(mod)] }]),
    encode([0, { itemInfo: [encode({ ...mod, Slot: 2147483648 })] }]),
    encode([0, { itemInfo: [encode({ ...mod, ModID: '' })] }]),
    encode([0, { itemInfo: [encode(mod).slice(0, -1)] }]),
    encode([0, { itemInfo: [Uint8Array.from([...encode(mod), 0])] }]),
  ]) {
    const animation = await load(value)
    expect(animation.references).toBeNull()
    expect(animation.itemIndex.get(12)).toEqual(instance)
    expect(animation.sections).toContainEqual(
      expect.stringContaining('Studio resolver preserved only'),
    )
  }
})
