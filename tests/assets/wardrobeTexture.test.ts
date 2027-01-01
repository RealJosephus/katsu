import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { readMakerTextures, readWardrobeTexture } from '../../src/assets/makerTextures'
import { memorySource } from '../../src/io/source'
import { textureArchive } from './textureFixture'

const { block, texture } = await createDecoders(await readFile('src/assets/generated/blocks.wasm'))
const expand = async (...args: Parameters<typeof texture>) => texture(...args)
const exportsMap = [['Published', 3n]] as const
const bc = { type: 12, count: 1, pixels: Buffer.alloc(16) }
function open(input: Uint8Array, name = 'Published', compressed = true) {
  return readWardrobeTexture(memorySource(input), name, block, expand, compressed)
}

it('follows local Texture2D exports ahead of internal names, preserving exact paths and rejecting ambiguity', async () => {
  const source = textureArchive(undefined, bc, 'Published', [
    ['Published', 3n],
    ['Published', 4n],
    ['nested/Published.png', 2n],
    ['folder/material.tga', 2n],
  ])
  expect(await open(source)).toMatchObject({ key: 'Published', pathId: 3n, objectName: 'Other' })
  expect(await open(source, 'Material')).toMatchObject({ key: 'folder/material.tga', pathId: 2n })
  await expect(open(source, 'Other')).rejects.toThrow('Missing')
  await expect(open(textureArchive(undefined, bc, 'Tint'))).rejects.toThrow('directory')
  for (const entries of [
    [
      ['Published', 3n],
      ['Published', 2n],
    ],
    [
      ['a/published.tga', 2n],
      ['b/published.png', 3n],
    ],
  ] as const)
    await expect(open(textureArchive(undefined, bc, 'Tint', entries))).rejects.toThrow('Ambiguous')
  await expect(open(textureArchive(undefined, bc, 'Tint', [['Published', 77n]]))).rejects.toThrow(
    'Unresolved',
  )
})

it('requires a current export within the original typed query for an explicit object selection', async () => {
  const data = memorySource(
    textureArchive(undefined, bc, 'Tint', [
      ['a/Shared.png', 2n],
      ['a/Shared.png', 3n],
      ['Private', 2n],
    ]),
  )
  const ref = { ordinal: 0, key: 'a/Shared.png', pathId: 3n }
  const read = (selection: typeof ref) =>
    readWardrobeTexture(data, 'Shared', block, expand, false, undefined, selection)
  expect((await read(ref)).objectName).toBe('Other')
  expect((await read({ ...ref, pathId: 2n })).objectName).toBe('Tint')
  await expect(read({ ...ref, key: 'Private', pathId: 2n })).rejects.toThrow('Missing')
  await expect(read({ ...ref, pathId: 1n })).rejects.toThrow('Missing')
  await expect(read({ ...ref, ordinal: 1 })).rejects.toThrow('changed')
})

it('interprets a zero mip count only for one complete package level and expands unaligned BC images', async () => {
  const zero = textureArchive(undefined, { ...bc, count: 0 }, 'Tint', exportsMap)
  expect(await open(zero)).toMatchObject({
    storedMipCount: 0,
    texture: { format: 'bc3', mipCount: 1 },
  })
  await expect(
    readMakerTextures(memorySource(zero), new Set(['Tint']), block, undefined),
  ).rejects.toThrow()
  const invalid = textureArchive(
    undefined,
    { ...bc, count: 0, pixels: Buffer.alloc(32) },
    'Tint',
    exportsMap,
  )
  await expect(open(invalid)).rejects.toThrow('length')
  const partial = textureArchive(
    'anisoOff',
    { ...bc, count: 2, pixels: Buffer.alloc(32) },
    'Tint',
    exportsMap,
  )
  expect(await open(partial)).toMatchObject({
    storedMipCount: 2,
    texture: { mipCount: 2, anisotropy: 0 },
  })
  const unaligned = textureArchive(undefined, { ...bc, width: 3 }, 'Tint', exportsMap)
  const { texture: t } = await open(unaligned)
  expect(t.format).toBe('rgba8')
  expect(t.pixels).toHaveLength(48)
})

it('converts ARGB and RGB without losing hidden color and recognizes only valid exporter suffixes', async () => {
  for (const type of [3, 5]) {
    const stride = type === 3 ? 3 : 4
    const p = Buffer.from(type === 3 ? [19, 21, 53] : [0, 19, 21, 53])
    const pixels = Buffer.concat(Array(16).fill(p))
    const footer = Buffer.concat([Buffer.alloc(8), Buffer.from('TRUEVISION-XFILE.\0')])
    for (let i = 0; i < 24; i += stride) footer.subarray(i, i + stride).reverse()
    const load = (suffix: Buffer) =>
      open(
        textureArchive(
          undefined,
          { type, count: 1, pixels: Buffer.concat([pixels, suffix]) },
          'Tint',
          exportsMap,
        ),
      )
    for (const suffix of [Buffer.alloc(0), footer, ...(type === 3 ? [Buffer.alloc(2)] : [])]) {
      const t = (await load(suffix)).texture
      expect(t.format).toBe('rgba8')
      expect([...t.pixels]).toEqual(
        Array(16)
          .fill([19, 21, 53, type === 3 ? 255 : 0])
          .flat(),
      )
    }
    footer[16] = 0
    await expect(load(footer)).rejects.toThrow('suffix')
    await expect(load(Buffer.of(0, 1))).rejects.toThrow()
    await expect(load(Buffer.alloc(1))).rejects.toThrow('length')
  }
})
