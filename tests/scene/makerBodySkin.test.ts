import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { memorySource } from '../../src/io/source'
import { bindMakerBodySkin, makerBodyNormals } from '../../src/scene/makerBodySkin'
import { readMakerBody } from '../../src/scene/makerBodyTongue'
import { readMakerSkeleton } from '../../src/scene/makerSkeleton'
import { bodyTongueFixture } from '../assets/bodyTongueFixture'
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
