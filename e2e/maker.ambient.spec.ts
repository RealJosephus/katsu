import { expect, test } from '@playwright/test'
import { makerSceneFile } from '../tests/fixtures/makerScene'
import { openRuntime } from './browser'

test('loads linear flat lighting from the selected Maker player scene', async ({ page }) => {
  await openRuntime(page)
  const settings = Buffer.alloc(332)
  settings.writeFloatLE(0.03125, 36)
  settings.writeFloatLE(0.5, 40)
  settings.writeFloatLE(1, 44)
  settings.writeFloatLE(2, 84)
  settings.writeInt32LE(3, 88)
  const result = await page.evaluate(
    async (data) => {
      const path = '/web/legacy/maker.js'
      const { loadMakerAmbient }: typeof import('../src/web/legacy/maker') = await import(path)
      const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
      const load = (name: string) =>
        loadMakerAmbient(new File([bytes], name), new AbortController().signal)
      const wrong = await load('level1').then(
        () => false,
        (err: Error) => err.message,
      )
      return { wrong, color: await load('level2') }
    },
    makerSceneFile([settings]).toString('base64'),
  )
  expect(result.wrong).toContain('Maker scene')
  expect(result.color[0]).toBeCloseTo(0.03125 / 12.92, 7)
  expect(result.color[1]).toBeCloseTo(0.21404114, 7)
  expect(result.color[2]).toBe(1)
})
