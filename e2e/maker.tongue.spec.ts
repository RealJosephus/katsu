import { expect, test } from '@playwright/test'
import { bodyTongueFixture } from '../tests/assets/bodyTongueFixture'
import { openRuntime } from './browser'

test('resolves both body tongues without detaching shared material images across worker transfers', async ({
  page,
}) => {
  await openRuntime(page)
  const results = await page.evaluate(
    async (bytes) => {
      const path = '/web/legacy/maker.js'
      const { loadMakerBodyTongue }: typeof import('../src/web/legacy/maker') = await import(path)
      const source = new File([Uint8Array.from(bytes)], 'oo_base.unity3d')
      const signal = new AbortController().signal
      const rows = []
      for (const sex of [0, 1] as const) {
        const current = await loadMakerBodyTongue(source, sex, sex === 0, signal)
        const { rig, mesh } = current.parts[0]!
        const images = current.materials.get(rig.rendererId)![0]!.images
        rows.push([
          Number(rig.rendererId),
          rig.bones.length,
          mesh.positions.length,
          images[0]!.texture.format,
          images[0] === images[2],
          images[0]!.texture.pixels.byteLength,
        ])
      }
      const errors = []
      for (const [file, s] of [
        [new File([], 'bo_head_00.unity3d'), signal],
        [source, AbortSignal.abort()],
      ] as const) {
        try {
          await loadMakerBodyTongue(file, 1, true, s)
        } catch (e) {
          errors.push(String(e))
        }
      }
      return { rows, errors }
    },
    [...bodyTongueFixture()],
  )
  expect(results.rows).toEqual([
    [1200, 8, 15, 'bc1', true, 8],
    [2200, 8, 15, 'rgba8', true, 64],
  ])
  expect(results.errors).toEqual([
    expect.stringContaining('base archive'),
    expect.stringContaining('AbortError'),
  ])
})
