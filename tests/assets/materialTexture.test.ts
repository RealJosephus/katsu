import { readFile } from 'node:fs/promises'
import { it, expect } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { openSerializedBundle } from '../../src/assets/bundleObject'
import { readMaterialSet } from '../../src/assets/material'
import { materialTextureRef, readMaterialTexture } from '../../src/assets/materialTexture'
import { makerMipPlan, makerMipLayout } from '../../src/assets/makerTextures'
import { memorySource, maxWindow } from '../../src/io/source'
import { installMaterial, paintId } from './materialFixture'
import { assembleScene, sceneRecords } from './sceneFixture'

const { block, texture } = await createDecoders(await readFile('src/assets/generated/blocks.wasm'))
const expand = async (...args: Parameters<typeof texture>) => texture(...args)

async function open(options: Parameters<typeof installMaterial>[1] = {}) {
  const scene = sceneRecords()
  installMaterial(scene, options)
  const source = memorySource(assembleScene(scene).bundle)
  const { stream, file } = await openSerializedBundle(source, block)
  try {
    const { materials } = await readMaterialSet(stream, file, [21n])
    const m = materials.get(21n)!
    const ref = materialTextureRef(m, 0)
    return { source, m, ref, other: file.objects.get(49n)!.range }
  } finally {
    stream.clearCache()
  }
}

it('follows a non-exported material texture by signed PathID past a duplicate name', async () => {
  const { source, m, ref } = await open()
  const raw = await readMaterialTexture(source, ref, 0, true, block, expand)
  expect(raw).toMatchObject({
    pathId: paintId,
    objectName: 'Cloth',
    firstLevel: 0,
    nextLevel: null,
    storedMipCount: 1,
    texture: { width: 4, height: 4, format: 'bc1', repeat: true, srgb: true },
  })
  expect([...raw.texture.pixels]).toEqual([0, 248, 0, 0, 0, 0, 0, 0])
  const decoded = await readMaterialTexture(source, ref, 0, false, block, expand)
  expect(decoded.texture.format).toBe('rgba8')
  expect([...decoded.texture.pixels]).toEqual(Array(16).fill([255, 0, 0, 255]).flat())
  expect(() => materialTextureRef(m, 1)).toThrow('null')
  expect(() => materialTextureRef(m, 2)).toThrow('missing')
  expect(() => materialTextureRef(m, 3)).toThrow('slot')
})

it('keeps BC format across aligned base images with sub-block tail dimensions', async () => {
  const pixels = Buffer.from(Array.from({ length: 24 }, (_, i) => i))
  const { source, ref } = await open({
    image: { width: 4, height: 4, count: 3, format: 10, pixels },
  })
  const tail = await readMaterialTexture(source, ref, 1, true, block, expand)
  expect(tail).toMatchObject({
    width: 4,
    height: 4,
    mipCount: 3,
    nextLevel: null,
    texture: { format: 'bc1', width: 2, height: 2, mipCount: 2 },
  })
  expect([...tail.texture.pixels]).toEqual([...pixels.subarray(8)])
})

it('rejects substitutions of the snapshot, material slot, name, or local target', async () => {
  const { source, ref, other } = await open()
  const read = (part: Partial<typeof ref>, level = 0, signal?: AbortSignal) =>
    readMaterialTexture(source, { ...ref, ...part }, level, true, block, expand, signal)
  await expect(read({ target: { ...ref.target, version: 'changed' } })).rejects.toThrow('version')
  await expect(read({ range: { ...ref.range, length: 12 } })).rejects.toThrow('range')
  await expect(read({ textureId: 49n, target: other })).rejects.toThrow('binding')
  await expect(read({ materialId: paintId })).rejects.toThrow('material')
  await expect(read({ slot: 2 })).rejects.toThrow('binding')
  await expect(read({ slot: -1 })).rejects.toThrow('slot')
  await expect(read({ name: 'Other' })).rejects.toThrow('binding')
  for (const level of [-1, 0.5, 1, NaN]) await expect(read({}, level)).rejects.toThrow('level')
  await expect(read({}, 0, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
})

it('splits a 4096-square chain at full mip boundaries and leaves the contiguous transfer limit intact', async () => {
  const { levels, bytes } = makerMipPlan(4096, 4096, 13, 'bc1')
  expect(() => makerMipLayout(4096, 4096, 13, 'bc1')).toThrow('Oversized')
  const pixels = Buffer.alloc(bytes)
  for (const level of levels) pixels.fill(level.mipLevel, level.offset, level.offset + level.length)
  const { source, ref } = await open({
    image: { width: 4096, height: 4096, count: 13, format: 10, pixels },
  })
  const first = await readMaterialTexture(source, ref, 0, true, block, expand)
  expect(first).toMatchObject({
    width: 4096,
    height: 4096,
    mipCount: 13,
    firstLevel: 0,
    nextLevel: 1,
    texture: { mipCount: 1, width: 4096, height: 4096, format: 'bc1' },
  })
  expect(first.texture.pixels.length).toBe(maxWindow / 8)
  const rest = await readMaterialTexture(source, ref, first.nextLevel!, true, block, expand)
  expect(rest).toMatchObject({
    firstLevel: 1,
    nextLevel: null,
    texture: { format: 'bc1', mipCount: 12, width: 2048, height: 2048 },
  })
  expect(Buffer.concat([first.texture.pixels, rest.texture.pixels]).equals(pixels)).toBe(true)
  const end = await readMaterialTexture(source, ref, 12, false, block, expand)
  expect(end).toMatchObject({
    firstLevel: 12,
    nextLevel: null,
    texture: { width: 1, height: 1, mipCount: 1 },
  })
  expect(end.texture.pixels).toEqual(texture('bc1', pixels.subarray(-8), 1, 1))
})
