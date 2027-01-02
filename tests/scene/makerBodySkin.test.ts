import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { memorySource } from '../../src/io/source'
import { bindMakerBodySkin, makerBodyNormals } from '../../src/scene/makerBodySkin'
import { readMakerBody } from '../../src/scene/makerBodyTongue'
import { readMakerSkeleton } from '../../src/scene/makerSkeleton'
import { bodyMaterialFixture, bodyTongueFixture } from '../assets/bodyTongueFixture'
import { skeletonFixture } from '../assets/skeletonFixture'

it('preserves authored normal lengths and clamps the blend at half size', () => {
  const min = Float32Array.of(0, 1, 0)
  const max = Float32Array.of(-1, 0, 0)
  const blend = (size: number) => makerBodyNormals({ min, max }, size)
  expect(blend(-0.25)).toEqual(min)
  expect([...blend(0.125)]).toEqual([-0.25, 0.75, 0])
  expect([...blend(0.25)]).toEqual([-0.5, 0.5, 0])
  expect(blend(0.5)).toEqual(max)
  expect(blend(1.25)).toEqual(max)
  blend(0).fill(1)
  expect([...min]).toEqual([0, 1, 0])
  expect(() => blend(Infinity)).toThrow('blend')
  expect(() => makerBodyNormals({ min, max: max.slice(1) }, 0)).toThrow('blend')
})

it('binds the body and its shadow child without dropping an unused trailing joint', async () => {
  const { block, texture } = await createDecoders(
    await readFile('src/assets/generated/blocks.wasm'),
  )
  const skeleton = await readMakerSkeleton(memorySource(skeletonFixture()), block)
  function read(sex: 0 | 1, fault?: 'caster') {
    return readMakerBody(
      memorySource(bodyTongueFixture(fault, true)),
      sex,
      block,
      {
        compressed: true,
        expand: async (...a) => texture(...a),
      },
      true,
    )
  }
  const { tongue, skin } = await read(0)
  expect(tongue.hierarchy).toBe(skin!.hierarchy)
  const mounted = bindMakerBodySkin(skin!, skeleton)
  expect(mounted.skin.material).toBeUndefined()
  expect(mounted.shadow.material).toBeUndefined()
  const geometry = mounted.sample(0.3)
  expect(geometry.bones.map((i) => skeleton.nodes[i]!.name)).toEqual([
    'cf_s_head',
    'cf_j_tang_01',
    'cf_j_root',
  ])
  expect(geometry.inverseBind).toHaveLength(32)
  expect(mounted.shadow.geometry.bones).toEqual(geometry.bones)
  expect(mounted.shadow.geometry.name).toBe('o_shadowcaster_cm')
  expect(mounted.shadow.part.rig.shadows?.casting).toBe(3)
  expect(mounted.skin.indices).toEqual(Uint32Array.of(0, 1, 2, 2, 4, 3))
  await expect(read(0, 'caster')).rejects.toThrow('body hierarchy')
  await expect(read(1)).rejects.toThrow('body renderer')
})

it('resolves body and shadow materials by file even when every object ID collides', async () => {
  const { block, texture } = await createDecoders(
    await readFile('src/assets/generated/blocks.wasm'),
  )
  const skeleton = await readMakerSkeleton(memorySource(skeletonFixture()), block)
  const prefab = memorySource(bodyTongueFixture(undefined, true))
  const dependency = memorySource(bodyMaterialFixture())
  function read(compressed: boolean, dependencies = [dependency]) {
    return readMakerBody(
      prefab,
      0,
      block,
      {
        compressed,
        dependencies,
        expand: async (...a) => texture(...a),
      },
      true,
    )
  }
  for (const compressed of [true, false]) {
    const { skin, tongue } = await read(compressed)
    const mounted = bindMakerBodySkin(skin!, skeleton)
    const main = mounted.skin.material!
    const shadow = mounted.shadow.material!
    expect(tongue.materials.size).toBe(1)
    expect(skin!.materials!.size).toBe(2)
    expect(shadow).toBe(tongue.materials.get(tongue.parts[0]!.rig.rendererId)![0])
    expect(main.material.pathId).toBe(shadow.material.pathId)
    expect(main.material.queue).toBe(2350)
    expect(shadow.material.queue).toBe(3040)
    expect(main.images[1]).toBeNull()
    expect(main.images[0]).toBe(main.images[2])
    const pixels = (m: typeof main) => [...m.images[0]!.texture.pixels.subarray(0, 4)]
    expect(pixels(main)).toEqual(compressed ? [0, 248, 0, 0] : [255, 0, 0, 255])
    expect(pixels(shadow)).toEqual(compressed ? [224, 7, 0, 0] : [0, 255, 0, 255])
    const id = mounted.skin.part.rig.rendererId
    skin!.materials!.set(id, [shadow])
    expect(() => bindMakerBodySkin(skin!, skeleton)).toThrow('body material')
    skin!.materials!.set(id, [main])
    skin!.materials!.delete(mounted.shadow.part.rig.rendererId)
    expect(() => bindMakerBodySkin(skin!, skeleton)).toThrow('body material')
  }
  await expect(read(true, [])).rejects.toThrow('Missing Maker head dependency')
  await expect(read(true, [dependency, dependency])).rejects.toThrow(
    'Ambiguous Maker head dependency',
  )
})
