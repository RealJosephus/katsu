import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createDecoders } from '../../src/assets/blocks'
import { readBundleExports } from '../../src/assets/bundleObject'
import { readWardrobeTexture } from '../../src/assets/makerTextures'
import { memorySource } from '../../src/io/source'
import { words } from './archive'
import { assembleScene, label, pointer } from './sceneFixture'

const { block, texture } = await createDecoders(await readFile('src/assets/generated/blocks.wasm'))
const expand = async (...args: Parameters<typeof texture>) => texture(...args)
const key = -(1n << 62n) + 13n
const directory = 'f284abb6f2df17ebedae2b6b50436810'
const pixels = '01053c13f5acc24d9236a5e6e7e1410d'

function archive({
  version = '5.6.2f1',
  platform = 5,
  assetHash = directory,
  textureHash = pixels,
  stripped = false,
  extra = 0,
} = {}) {
  const header = Buffer.alloc(20)
  header.writeUInt32BE(17, 8)
  const prefix = Buffer.concat([
    header,
    Buffer.from(version + '\0'),
    words(platform),
    Buffer.of(0),
    words(2),
  ])
  function type(id: number, hash: string) {
    return Buffer.concat([
      words(id),
      Buffer.of(Number(stripped), 255, 255),
      Buffer.from(hash, 'hex'),
    ])
  }
  const classes = [type(142, assetHash), type(28, textureHash)]
  const data = Buffer.concat([
    label('Test'),
    words(1),
    pointer(key),
    words(1),
    label('icons/sample.png'),
    words(0, 1),
    pointer(key),
    words(0, 0),
    pointer(0n),
    words(1),
    label('Icons'),
    words(1),
    label('Materials'),
    words(0),
    Buffer.alloc(extra),
  ])
  const image = Buffer.concat([
    label('Interior'),
    words(1, 1, 4, 4, 1, 1, 1, 2, 1, 1, 0, 1, 0, 1, 4),
    Buffer.of(14, 230, 212, 0),
    words(0, 0),
    label(''),
  ])
  const { bundle } = assembleScene({
    prefix,
    classes,
    objects: [
      { id: 1n, index: 0, data },
      { id: key, index: 1, data: image },
    ],
  })
  return memorySource(bundle)
}

it('reads declared bundle exports and image data without embedded fields for exact known versions', async () => {
  for (const version of ['5.6.2f1', '5.6.2f1\n2']) {
    const source = archive({ version })
    expect((await readBundleExports(source, block)).entries).toEqual([
      { key: 'icons/sample.png', fileId: 0, pathId: key, classId: 28 },
    ])
    const object = await readWardrobeTexture(source, 'Sample', block, expand, true)
    expect(object.objectName).toBe('Interior')
    expect([...object.texture.pixels]).toEqual([14, 230, 212, 0])
  }
})

it('rejects unknown producer strings, platforms, class signatures and malformed records', async () => {
  for (const input of [
    { version: '5.6.2f1\n1' },
    { version: '5.6.2f2' },
    { platform: 19 },
    { stripped: true },
    { assetHash: pixels },
  ]) {
    await expect(readBundleExports(archive(input), block)).rejects.toThrow('v17 type tree')
  }
  await expect(
    readWardrobeTexture(archive({ textureHash: directory }), 'Sample', block, expand, true),
  ).rejects.toThrow('v17 type tree')
  await expect(readBundleExports(archive({ extra: 4 }), block)).rejects.toThrow('trailing')
})
