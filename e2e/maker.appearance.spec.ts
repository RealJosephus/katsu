import { expect, test } from '@playwright/test'
import { characterLists } from '../tests/assets/patternFixture'
import { textureArchive } from '../tests/assets/textureFixture'
import { appearanceLists } from '../tests/fixtures/appearance'
import { openRuntime } from './browser'

test('resolves the opening Maker choices and fetches only the requested images', async ({
  page,
}) => {
  await openRuntime(page)
  const { base, extra } = appearanceLists()
  const inputs = {
    base: [...characterLists(base)],
    extra: [...characterLists(extra)],
    icon: [
      ...textureArchive(
        undefined,
        { type: 3, count: 1, srgb: true, pixels: Buffer.alloc(48, 47) },
        'Detail3',
      ),
    ],
    normal: [...textureArchive(undefined, undefined, 'Normal3')],
  }
  const result = await page.evaluate(async (data) => {
    const path = '/web/legacy/maker.js'
    const {
      loadMakerAppearanceLists,
      loadMakerAppearanceImages,
    }: typeof import('../src/web/legacy/maker') = await import(path)
    const file = (bytes: number[], name: string) =>
      new File([Uint8Array.from(bytes)], name + '.unity3d')
    const base = file(data.base, '00'),
      extra = file(data.extra, '50')
    const { signal } = new AbortController()
    const { heads, face, body } = await loadMakerAppearanceLists(base, extra, signal)
    const row = face.get(3)!
    const { normal, line } = row.maps!
    const icon = row.thumbnail
    const images = new Map([
      ['chara/thumb/mt_face_detail_00.unity3d', file(data.icon, 'mt_face_detail_00')],
      ['chara/mt_face_detail_00.unity3d', file(data.normal, 'mt_face_detail_00')],
    ])
    const same = { ...icon }
    const packed = await loadMakerAppearanceImages(images, [icon, same, normal], true, signal)
    const expanded = await loadMakerAppearanceImages(images, [normal], false, signal)
    const failures: string[] = []
    for (const action of [
      () => loadMakerAppearanceLists(extra, base, signal),
      () => loadMakerAppearanceImages(images, [line], true, signal),
      () => loadMakerAppearanceImages(images, [body.get(0)!.maps!.line], true, signal),
      () => loadMakerAppearanceImages(images, [normal], true, AbortSignal.abort()),
    ]) {
      try {
        await action()
      } catch (e) {
        failures.push(String(e))
      }
    }
    return {
      heads: [...heads.keys()],
      face: [...face.keys()],
      body: [...body.keys()],
      shared: packed.get(icon) === packed.get(same),
      icon: packed.get(icon)?.pixels[0],
      normal: packed.get(normal)?.format,
      decoded: [...expanded.get(normal)!.pixels.subarray(0, 4)],
      failures,
    }
  }, inputs)
  expect(result).toEqual({
    heads: [0, 201, 200],
    face: [0, 3, 5, 1, 2, 4],
    body: [0, 2, 3, 1],
    shared: true,
    icon: 47,
    normal: 'bc3',
    decoded: [255, 0, 0, 255],
    failures: [
      expect.stringContaining('character lists'),
      expect.stringContaining('Missing Maker texture'),
      expect.stringContaining('Missing Maker appearance archive'),
      expect.stringContaining('AbortError'),
    ],
  })
})
