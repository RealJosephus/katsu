import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { readMakerEyes } from '../../src/assets/makerEyes'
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

function archive(fault?: Fault) {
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
  field(1, 'GLTextureSettings', 'm_TextureSettings', 8)
  field(2, 'int', 'm_WrapMode', 4)
  field(2, 'int', 'm_FilterMode', 4)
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
    const data = Buffer.concat([
      label(name),
      words(
        4,
        4,
        fault === 'size' ? 15 : 16,
        i === 0 || fault === 'format' ? 1 : 12,
        fault === 'mip' ? 2 : 1,
        fault === 'count' ? 3 : 1,
        fault === 'dimension' ? 3 : 2,
        fault === 'space' ? 2 : 0,
        fault === 'wrap' ? 2 : 1,
        fault === 'filter' ? 0 : 1,
        fault === 'length' ? 32 : 16,
      ),
      Buffer.of(255, 0, 0, 0, 0, 0, 0, 0, 0, 248, 0, 0, 0, 0, 0, 0),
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
