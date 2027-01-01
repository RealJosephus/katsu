import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'
import { linkedBundle } from '../tests/assets/linkedBundle'
import { archive } from '../tests/assets/archive'
import { samplePreview } from '../tests/fixtures/kk'
import { wardrobeSheet, patternSheet } from '../tests/fixtures/wardrobePackage'

test('opens a selected bundle and decodes texture overrides by content with a snapshot guard', async ({
  page,
}) => {
  await openRuntime(page)
  const jpeg = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(7, 5)
    const context = canvas.getContext('2d')!
    context.fillStyle = '#6187a1'
    context.fillRect(0, 0, 7, 5)
    const blob = await canvas.convertToBlob({ type: 'image/jpeg' })
    return Array.from(new Uint8Array(await blob.arrayBuffer()))
  })
  const bytes = archive([
    {
      name: 'manifest.xml',
      bytes: Buffer.from('<manifest schema-ver="1"><guid>pack</guid></manifest>'),
    },
    {
      name: wardrobeSheet,
      bytes: patternSheet(
        '37,A,cloth/base.bundle,North,icons/set.unity3d,clamp_a\n38,B,cloth/images.unity3d,pattern,icons/set.unity3d,b',
      ),
    },
    { name: 'abdata/cloth/base.bundle', bytes: linkedBundle() },
    { name: 'abdata/cloth/images/pattern.png', bytes: Buffer.from(samplePreview()) },
    { name: 'abdata/icons/set/clamp_a.png', bytes: Buffer.from(jpeg), method: 8 },
    { name: 'abdata/icons/set/b.png', bytes: Buffer.from('unsupported') },
  ]).bytes
  const result = await page.evaluate(async (data) => {
    const path = '/web/legacy/maker.js'
    const {
      WardrobeIndex,
      loadMakerWardrobePackage,
      loadMakerWardrobeResource,
    }: typeof import('../src/web/legacy/maker') = await import(path)
    const { signal } = new AbortController()
    const { openFiles, Workspace } = window.runtime
    const open = async () => {
      const { loaded, errors } = await openFiles(
        new Workspace(),
        [new File([Uint8Array.from(data)], 'Pack.zipmod')],
        signal,
      )
      if (errors.length) throw errors[0]!.cause
      return loaded[0]!
    }
    const asset = await open()
    const index = new WardrobeIndex([await loadMakerWardrobePackage(asset, signal)])
    const row = (slot: number) =>
      index.resolve({ guid: 'pack', category: 430, slot }).candidates[0]!
    const read = async (slot: number, kind: 'main' | 'thumbnail') => {
      const value = await loadMakerWardrobeResource(asset, row(slot), kind, signal)
      if (value.kind === 'bundle') return value.bundle.format
      const { width, height, blob, repeat, mipCount } = value.image
      return { width, height, type: blob.type, repeat, mipCount }
    }
    const bundle = await read(37, 'main')
    const png = await read(38, 'main')
    const jpeg = await read(37, 'thumbnail')
    const unsupported = await read(38, 'thumbnail').then(
      () => false,
      (e) => String(e).includes('Unsupported wardrobe image format'),
    )
    const stale = await loadMakerWardrobeResource(await open(), row(37), 'main', signal).then(
      () => false,
      (e) => String(e).includes('Source version'),
    )
    return { bundle, png, jpeg, unsupported, stale }
  }, Array.from(bytes))
  expect(result).toEqual({
    bundle: 'unity',
    png: { width: 1, height: 1, type: 'image/png', repeat: true, mipCount: 1 },
    jpeg: { width: 7, height: 5, type: 'image/jpeg', repeat: false, mipCount: 3 },
    unsupported: true,
    stale: true,
  })
})
