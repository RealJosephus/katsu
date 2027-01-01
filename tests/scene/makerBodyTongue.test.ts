import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { memorySource } from '../../src/io/source'
import { readMakerBodyTongue, bindMakerBodyTongue } from '../../src/scene/makerBodyTongue'
import { readMakerSkeleton } from '../../src/scene/makerSkeleton'
import { bodyTongueFixture } from '../assets/bodyTongueFixture'
import { skeletonFixture } from '../assets/skeletonFixture'

async function inputs() {
  const { block, texture } = await createDecoders(
    await readFile('src/assets/generated/blocks.wasm'),
  )
  function read(sex: 0 | 1, fault?: Parameters<typeof bodyTongueFixture>[0], signal?: AbortSignal) {
    return readMakerBodyTongue(
      memorySource(bodyTongueFixture(fault)),
      sex,
      block,
      { compressed: true, expand: async (...a) => texture(...a) },
      signal,
    )
  }
  return { read, block }
}

it('reads the selected body skin and local texture references without accepting an unrelated skeleton', async () => {
  const { read, block } = await inputs()
  const skeleton = await readMakerSkeleton(memorySource(skeletonFixture()), block)
  for (const sex of [0, 1] as const) {
    const tongue = await read(sex)
    const id = sex === 0 ? 1200n : 2200n
    const part = tongue.parts[0]!
    expect(part.rig.rendererId).toBe(id)
    expect(part.rig.bones).toHaveLength(8)
    expect(part.mesh.blendShapes.channels).toEqual([])
    expect(tongue.materials.get(id)![0]!.images[0]!.texture.format).toBe('bc1')
    expect(() => bindMakerBodyTongue(tongue, skeleton)).toThrow('assignment')
  }
})

it('rejects the wrong parent, repeated slots, external joints and morph channels', async () => {
  const { read } = await inputs()
  for (const fault of ['branch', 'duplicate', 'shape'] as const)
    await expect(read(1, fault)).rejects.toThrow('tongue hierarchy')
  await expect(read(0, 'detached')).rejects.toThrow('Detached')
  await expect(read(1, undefined, AbortSignal.abort())).rejects.toThrow(/abort/i)
})
