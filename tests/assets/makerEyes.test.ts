import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { readMakerEyes } from '../../src/assets/makerEyes'
import { makerMipLayout, readMakerTextures } from '../../src/assets/makerTextures'
import { memorySource } from '../../src/io/source'
import { words } from './archive'
import { treeBuilder } from './linkedBundle'
import { assembleScene, label, sceneRecords } from './sceneFixture'

const { block, texture } = await createDecoders(await readFile('src/assets/generated/blocks.wasm'))
const row = {
  id: 1,
  morph: 0,
  showBase: true,
  showIris: true,
  overlay: { archive: 'chara/mt_eye_00.unity3d', name: 'Tint' },
}
type Fault =
  | 'count'
  | 'missing'
  | 'duplicate'
  | 'wrap'
  | 'space'
  | 'format'
  | 'mip'
  | 'dimension'
  | 'size'
  | 'length'
  | 'path'
  | 'external'
  | 'filter'
  | 'aniso'
  | 'anisoOff'
  | 'anisoHigh'
  | 'bias'

function archive(
  fault?: Fault,
  image?: { type: number; count: number; pixels: Buffer; srgb?: boolean; filter?: number },
) {
  const { prefix } = sceneRecords()
  const { field, string, build } = treeBuilder()
  field(0, 'Texture2D', 'Base')
  string(1, 'm_Name')
  for (const name of [
    'm_Width',
    'm_Height',
    'm_CompleteImageSize',
    'm_TextureFormat',
    'm_MipCount',
    'm_ImageCount',
    'm_TextureDimension',
    'm_ColorSpace',
  ])
    field(1, 'int', name, 4)
  field(1, 'GLTextureSettings', 'm_TextureSettings', 16)
  field(2, 'int', 'm_WrapMode', 4)
  field(2, 'int', 'm_FilterMode', 4)
  field(2, 'int', 'm_Aniso', 4)
  field(2, 'float', 'm_MipBias', 4)
  field(1, 'TypelessData', 'image data')
  field(2, 'int', 'size', 4)
  field(2, 'UInt8', 'data', 1)
  field(1, 'StreamingInfo', 'm_StreamData')
  field(2, 'unsigned int', 'offset', 4)
  field(2, 'unsigned int', 'size', 4)
  string(2, 'path')
  const type = Buffer.concat([words(28), Buffer.of(0, 255, 255), Buffer.alloc(16), build()])
  const objects = [
    'Tint_low',
    fault === 'missing' ? 'Else' : 'Tint',
    fault === 'duplicate' ? 'Tint' : 'Other',
  ].map((name, i) => {
    const pixels = image?.pixels ?? Buffer.of(255, 0, 0, 0, 0, 0, 0, 0, 0, 248, 0, 0, 0, 0, 0, 0)
    const data = Buffer.concat([
      label(name),
      words(
        4,
        4,
        fault === 'size' ? 15 : pixels.length,
        i === 0 || fault === 'format' ? 1 : (image?.type ?? 12),
        fault === 'mip' ? 2 : (image?.count ?? 1) >>> 0,
        fault === 'count' ? 3 : 1,
        fault === 'dimension' ? 3 : 2,
        fault === 'space' ? 2 : Number(!!image?.srgb),
        fault === 'wrap' ? 2 : 1,
        fault === 'filter' ? 0 : (image?.filter ?? 1),
        fault === 'aniso' ? 2 : fault === 'anisoOff' ? 0 : fault === 'anisoHigh' ? 17 : 1,
        fault === 'bias' ? 0x3f800000 : 0,
        fault === 'length' ? 32 : pixels.length,
      ),
      pixels,
      words(0, fault === 'external' ? 16 : 0),
      label(fault === 'path' ? 'file' : ''),
    ])
    return { id: BigInt(i + 1), index: 0, data }
  })
  return memorySource(assembleScene({ prefix, classes: [type], objects }).bundle)
}

it('reads only referenced embedded images and preserves the source when transferring pixels', async () => {
  const source = archive()
  const packed = await readMakerEyes(source, [row, row], block, undefined)
  expect([...packed.keys()]).toEqual(['Tint'])
  const image = packed.get('Tint')!
  expect(image).toMatchObject({ width: 4, height: 4, format: 'bc3', repeat: false, srgb: false })
  expect(image.pixels).toHaveLength(16)
  structuredClone(image, { transfer: [image.pixels.buffer] })
  expect(image.pixels.byteLength).toBe(0)
  const expanded = await readMakerEyes(source, [row], block, async (...args) => texture(...args))
  expect(expanded.get('Tint')?.format).toBe('rgba8')
  expect(expanded.get('Tint')?.pixels).toEqual(
    Uint8Array.from({ length: 64 }, (_, i) => (i % 4 === 0 || i % 4 === 3 ? 255 : 0)),
  )
})

it('preserves the source anisotropy even on images with a single level', async () => {
  for (const fault of ['anisoOff', undefined, 'aniso'] as const) {
    const images = await readMakerEyes(archive(fault), [row], block, undefined)
    expect(images.get('Tint')?.anisotropy).toBe(fault === 'anisoOff' ? 0 : fault ? 2 : 1)
  }
  await expect(readMakerEyes(archive('anisoHigh'), [row], block, undefined)).rejects.toThrow()
})

it('retains independently authored BC tail blocks and expands each at its logical size', async () => {
  const pixels = Buffer.alloc(48)
  for (const [i, color] of [0xf800, 0x07e0, 0x001f].entries()) {
    pixels[i * 16] = 255
    pixels.writeUInt16LE(color, i * 16 + 8)
  }
  const names = new Set(['Tint'])
  const source = archive(undefined, { type: 12, count: 3, pixels })
  const compressed = (await readMakerTextures(source, names, block, undefined)).get('Tint')!
  for (const fault of ['aniso', 'bias'] as const) {
    const invalid = archive(fault, { type: 12, count: 3, pixels })
    await expect(readMakerTextures(invalid, names, block, undefined)).rejects.toThrow(/Unsupported/)
  }
  expect(compressed.mipCount).toBe(3)
  expect(compressed.pixels).toEqual(new Uint8Array(pixels))
  const decoded = await readMakerTextures(source, names, block, async (...args) => texture(...args))
  const image = decoded.get('Tint')!
  expect(image.format).toBe('rgba8')
  expect(image.pixels).toHaveLength(84)
  expect([...image.pixels.slice(-8)]).toEqual([0, 255, 0, 255, 0, 0, 255, 255])
  await expect(readMakerEyes(source, [row], block, undefined)).rejects.toThrow()
  for (const count of [1, 2, 4, 0, -1]) {
    const damaged = archive(undefined, { type: 12, count, pixels })
    await expect(readMakerTextures(damaged, names, block, undefined)).rejects.toThrow()
  }
  const controller = new AbortController()
  let calls = 0
  await expect(
    readMakerTextures(
      source,
      names,
      block,
      async (...args) => {
        calls++
        controller.abort(new Error('Stopped at first level'))
        return texture(...args)
      },
      controller.signal,
    ),
  ).rejects.toThrow(/Stopped/)
  expect(calls).toBe(1)
})

it('preserves eight-byte DXT1 mask levels and transparent selectors through expansion', async () => {
  const pixels = Buffer.from('00f8000000000000e0070000000000001f0000f8ffffffff', 'hex')
  const source = archive(undefined, { type: 10, count: 3, pixels })
  const names = new Set(['Tint'])
  const compressed = (await readMakerTextures(source, names, block, undefined)).get('Tint')!
  expect(compressed).toMatchObject({ format: 'bc1', mipCount: 3, srgb: false })
  expect(compressed.pixels).toEqual(new Uint8Array(pixels))
  const expanded = (
    await readMakerTextures(source, names, block, async (...args) => texture(...args))
  ).get('Tint')!
  expect(expanded.format).toBe('rgba8')
  expect([...expanded.pixels]).toEqual(
    Array.from({ length: 21 }, (_, i) =>
      i < 16 ? [255, 0, 0, 255] : i < 20 ? [0, 255, 0, 255] : [0, 0, 0, 0],
    ).flat(),
  )
  for (const length of [23, 25, 48]) {
    const malformed = archive(undefined, { type: 10, count: 3, pixels: Buffer.alloc(length) })
    await expect(readMakerTextures(malformed, names, block, undefined)).rejects.toThrow(/length/)
  }
  const { levels } = makerMipLayout(12, 4, 4, 'bc1')
  expect(levels.map(({ row, offset }) => [row, offset])).toEqual([
    [24, 0],
    [16, 24],
    [8, 40],
    [8, 48],
  ])
})

it('preserves embedded RGBA32 levels and unassociated color with or without a BC decoder', async () => {
  const pixels = Buffer.from(Array.from({ length: 84 }, (_, i) => (i * 43 + 89) % 256))
  pixels.set([127, 5, 230, 0], 0)
  pixels.set([249, 118, 7, 126], 80)
  const names = new Set(['Tint'])
  for (const srgb of [true, false]) {
    const source = archive(undefined, { type: 4, count: 3, pixels, srgb })
    for (const decoder of [
      undefined,
      async () => {
        throw new Error('Unexpected BC decode')
      },
    ]) {
      const image = (await readMakerTextures(source, names, block, decoder)).get('Tint')!
      expect(image).toMatchObject({ format: 'rgba8', mipCount: 3, srgb, repeat: false })
      expect(image.pixels).toEqual(new Uint8Array(pixels))
      structuredClone(image, { transfer: [image.pixels.buffer] })
    }
  }
  for (const length of [63, 64, 83, 85]) {
    const invalid = archive(undefined, { type: 4, count: 3, pixels: Buffer.alloc(length) })
    await expect(readMakerTextures(invalid, names, block, undefined)).rejects.toThrow(/length/)
  }
  const single = archive(undefined, { type: 4, count: 1, pixels: pixels.subarray(0, 64) })
  await expect(readMakerEyes(single, [row], block, undefined)).rejects.toThrow(/Unsupported/)
})

it('retains the archive mip filter through block expansion and keeps the eye contract narrow', async () => {
  const names = new Set(['Tint'])
  for (const filter of [1, 2]) {
    const source = archive(undefined, { type: 12, count: 3, pixels: Buffer.alloc(48), filter })
    for (const expand of [
      undefined,
      async (...args: Parameters<typeof texture>) => texture(...args),
    ]) {
      const image = (await readMakerTextures(source, names, block, expand)).get('Tint')!
      expect(image.trilinear).toBe(filter === 2)
    }
  }
  const eye = archive(undefined, { type: 12, count: 1, pixels: Buffer.alloc(16), filter: 2 })
  await expect(readMakerEyes(eye, [row], block, undefined)).rejects.toThrow(/Unsupported/)
  for (const filter of [0, 3]) {
    const source = archive(undefined, { type: 12, count: 3, pixels: Buffer.alloc(48), filter })
    await expect(readMakerTextures(source, names, block, undefined)).rejects.toThrow(/Unsupported/)
  }
})

it('keeps linear RGB24 ramp samples in source order without a display transfer', async () => {
  const pixels = Buffer.from(Array.from({ length: 48 }, (_, i) => i * 5))
  const source = archive(undefined, { type: 3, count: 1, pixels })
  const ramp = (await readMakerTextures(source, new Set(['Tint']), block, undefined)).get('Tint')!
  expect(ramp).toMatchObject({ srgb: false, repeat: false, format: 'rgba8', mipCount: 1 })
  expect([...ramp.pixels]).toEqual(
    Array.from({ length: 16 }, (_, i) => [15 * i, 15 * i + 5, 15 * i + 10, 255]).flat(),
  )
  await expect(readMakerEyes(source, [row], block, undefined)).rejects.toThrow()
  for (const [w, h, n] of [
    [4, 4, 0],
    [4, 4, 4],
    [4, 0, 1],
    [4, 1, 1.5],
    [4096, 4096, 2],
    [8, NaN, 1],
  ] as const)
    expect(() => makerMipLayout(w, h, n)).toThrow()
  const { levels, bytes, texels } = makerMipLayout(12, 4, 4)
  expect(levels.map(({ width, height, offset }) => [width, height, offset])).toEqual([
    [12, 4, 0],
    [6, 2, 48],
    [3, 1, 80],
    [1, 1, 96],
  ])
  expect([bytes, texels]).toEqual([112, 64])
})

it('rejects invalid texture layout, unresolvable links and inconsistent decoder output', async () => {
  for (const fault of [
    'count',
    'missing',
    'duplicate',
    'wrap',
    'space',
    'format',
    'mip',
    'dimension',
    'size',
    'length',
    'path',
    'external',
    'filter',
  ] as const)
    await expect(readMakerEyes(archive(fault), [row], block, undefined)).rejects.toThrow()
  const other = { ...row, overlay: { ...row.overlay, archive: 'chara/other.unity3d' } }
  await expect(readMakerEyes(archive(), [other], block, undefined)).rejects.toThrow(/archive/)
  await expect(
    readMakerEyes(archive(), [row], block, async () => new Uint8Array(4)),
  ).rejects.toThrow(/length/)
})
