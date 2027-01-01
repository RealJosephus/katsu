import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'
import { textureArchive } from '../tests/assets/textureFixture'
import { archive } from '../tests/assets/archive'
import { wardrobeSheet, patternSheet } from '../tests/fixtures/wardrobePackage'

test('resolves an exported wardrobe image when its object has a different internal name', async ({
  page,
}) => {
  await openRuntime(page)
  const pixels = Buffer.alloc(64)
  pixels.set([0, 31, 90, 231])
  const bundle = textureArchive(undefined, { type: 5, count: 1, pixels }, 'Tint', [['Tint', 3n]])
  const input = archive([
    {
      name: 'manifest.xml',
      bytes: Buffer.from('<manifest schema-ver="1"><guid>symbols</guid></manifest>'),
    },
    { name: wardrobeSheet, bytes: patternSheet('5,Patch,cloth/base.bundle,Tint,0,0', 431) },
    { name: 'abdata/cloth/base.bundle', bytes: Buffer.from(bundle), method: 8 },
  ]).bytes
  const result = await page.evaluate(async (data) => {
    const path = '/web/legacy/maker.js'
    const {
      WardrobeIndex,
      loadMakerWardrobePackage,
      loadMakerWardrobeTexture,
    }: typeof import('../src/web/legacy/maker') = await import(path)
    const { signal } = new AbortController()
    const { openFiles, Workspace } = window.runtime
    const { loaded, errors } = await openFiles(
      new Workspace(),
      [new File([Uint8Array.from(data)], 'Labels.zipmod')],
      signal,
    )
    if (errors.length) throw errors[0]!.cause
    const pkg = loaded[0]!
    const lib = new WardrobeIndex([await loadMakerWardrobePackage(pkg, signal)])
    const entry = lib.resolve({ guid: 'symbols', category: 431, slot: 5 }).candidates[0]!
    const value = await loadMakerWardrobeTexture(pkg, entry, 'main', true, signal)
    if (value.kind !== 'texture') throw new Error('Expected object texture')
    const { key, pathId, objectName, texture } = value.object
    return {
      key,
      pathId: String(pathId),
      objectName,
      format: texture.format,
      pixel: [...texture.pixels.subarray(0, 4)],
    }
  }, Array.from(input))
  expect(result).toEqual({
    key: 'Tint',
    pathId: '3',
    objectName: 'Other',
    format: 'rgba8',
    pixel: [31, 90, 231, 0],
  })
})
