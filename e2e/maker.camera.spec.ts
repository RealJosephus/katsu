import { expect, test, type Page } from '@playwright/test'
import type { MakerCamera } from '../src/scene/makerCamera'
import { openRuntime } from './browser'

declare global {
  interface Window {
    makerView: MakerCamera
    shots: ReturnType<typeof import('../src/web/legacy/maker/slots').mountCameraSlots>
    files: { count: number; json?: string }[]
    saveErrors: string[]
    stopView: () => void
  }
}

async function start(page: Page) {
  await page.setViewportSize({ width: 960, height: 540 })
  await openRuntime(page)
  await page.evaluate(async () => {
    const input = '/web/legacy/maker/camera.js'
    const model = '/scene/makerCamera.js'
    const { bindMakerCamera }: typeof import('../src/web/legacy/maker/camera') = await import(input)
    const { initialMakerCamera }: typeof import('../src/scene/makerCamera') = await import(model)
    const canvas = document.createElement('canvas')
    canvas.width = 1296
    canvas.height = 1080
    canvas.style.cssText = 'position:absolute;top:0;left:312px;width:648px;touch-action:none'
    document.body.append(canvas)
    window.makerView = initialMakerCamera
    window.stopView = bindMakerCamera(
      canvas,
      initialMakerCamera,
      (v) => (window.makerView = v),
    ).destroy
  })
  return () => page.evaluate(() => window.makerView)
}

test('routes captured camera motion at the scaled viewport and rolls back interrupted gestures', async ({
  page,
}) => {
  const state = await start(page)
  const initial = await state()
  const { mouse } = page
  await mouse.move(200, 40)
  await mouse.down()
  await mouse.move(400, 60)
  await mouse.up()
  expect(await state()).toEqual(initial)
  await mouse.down()
  await mouse.move(450, 90)
  expect(await state()).toMatchObject({ pitch: 12, yaw: 200 })
  await mouse.move(250, 110)
  expect(await state()).toMatchObject({ pitch: 20, yaw: 120 })
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await mouse.up()
  expect(await state()).toEqual(initial)
  await mouse.move(400, 210)
  await mouse.down()
  await mouse.move(350, 150)
  await mouse.up()
  expect(await state()).toMatchObject({ pitch: -24, yaw: 160 })
  const last = await state()
  await page.evaluate(() => window.stopView())
  await mouse.down()
  await mouse.move(440, 200)
  await mouse.up()
  expect(await state()).toEqual(last)
})

test.describe('touch camera', () => {
  test.use({ hasTouch: true })
  test('pans about the midpoint, pinches and resumes one-finger orbit without a jump', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'Multi-contact input uses Chromium touch dispatch')
    const state = await start(page)
    const initial = await state()
    const cdp = await page.context().newCDPSession(page)
    async function touch(
      type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
      ...points: [number, number, number?][]
    ) {
      await cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: points.map(([x, y, id], index) => ({ x, y, id: id ?? index })),
      })
    }
    await touch('touchStart', [500, 250])
    await touch('touchStart', [500, 250], [700, 250])
    await touch('touchMove', [450, 220], [750, 220])
    await expect.poll(async () => (await state()).distance).toBeCloseTo(1.4, 5)
    expect((await state()).target).toEqual([
      expect.closeTo(0, 6),
      expect.closeTo(1.546, 6),
      expect.closeTo(0, 6),
    ])
    await touch('touchCancel')
    await expect.poll(state).toEqual(initial)
    await touch('touchStart', [500, 250], [700, 250])
    // The points on touchEnd identify the contacts to lift.
    await touch('touchEnd', [700, 250, 1])
    await touch('touchMove', [560, 250])
    await touch('touchEnd')
    await expect.poll(state).toEqual({ ...initial, yaw: 204 })
    await cdp.detach()
  })
})

test('round-trips numbered MakerCam buttons, startup, capture visibility and write failures', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 900 })
  await openRuntime(page)
  await page.evaluate(async () => {
    const panel = '/web/legacy/maker/slots.js'
    const source = '/formats/kk/makerCam.js'
    const scene = '/scene/makerCamera.js'
    const { mountCameraSlots }: typeof import('../src/web/legacy/maker/slots') = await import(panel)
    const { readMakerCam, writeMakerShots }: typeof import('../src/formats/kk/makerCam') =
      await import(source)
    const { initialMakerCamera: base }: typeof import('../src/scene/makerCamera') = await import(
      scene
    )
    const image = document.createElement('canvas')
    image.width = image.height = 12
    const png = await new Promise<Blob>((resolve) => image.toBlob((blob) => resolve(blob!)))
    window.makerView = base
    window.files = []
    window.saveErrors = []
    let fail = true
    const profile = readMakerCam(
      [
        '[Maker]',
        'Camera Count = 2',
        'Startup Camera = 0',
        'Swap Buttons = true',
        'Config Window Resolution Adjust = true',
      ].join('\n'),
      writeMakerShots([{ ...base, yaw: 25 }]),
    )
    window.shots = mountCameraSlots(
      document.body,
      {
        profile,
        skin: { normal: png, hover: png, active: png, box: png },
        store: async (value) => {
          if (fail) {
            fail = false
            throw new Error('Storage unavailable')
          }
          window.files.push(value)
        },
      },
      () => window.makerView,
      (value) => (window.makerView = value),
      (err) => window.saveErrors.push(String(err)),
    )
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const save = button('Save camera 1')
  const restore = button('Load camera 1')
  const minus = button('Remove camera slot'),
    plus = button('Add camera slot')
  expect(await page.evaluate(() => window.makerView.yaw)).toBe(25)
  expect(await save.boundingBox()).toEqual({ x: 739, y: 7, width: 20, height: 21 })
  expect(await restore.boundingBox()).toEqual({ x: 739, y: 32, width: 20, height: 21 })
  await expect(minus).toBeDisabled()
  await save.click()
  await page.evaluate(() => window.shots.flush())
  expect(await page.evaluate(() => window.saveErrors)).toEqual(['Error: Storage unavailable'])
  await restore.click()
  expect(await page.evaluate(() => window.makerView.distance)).toBe(0)
  await button('Load camera 0').click()
  await save.click()
  await plus.click()
  await expect(button('Load camera 2')).toBeVisible()
  await minus.click()
  await expect(minus).toBeDisabled()
  expect(
    await page.evaluate(() =>
      window.files.map((f) => [
        f.count,
        f.json ? JSON.parse(f.json).map((shot: { Rot: { y: number } }) => shot.Rot.y) : null,
      ]),
    ),
  ).toEqual([
    [2, [25, 25]],
    [3, [25, 25, 25]],
    [2, null],
  ])
  await page.evaluate(() => window.shots.setCoverCapture(true))
  await expect(save).toBeHidden()
  await page.evaluate(() => window.shots.setCoverCapture(false))
  await expect(save).toBeVisible()
  await page.setViewportSize({ width: 800, height: 450 })
  await expect.poll(() => save.boundingBox()).toEqual({ x: 369.5, y: 3.5, width: 10, height: 10.5 })
  await page.evaluate(() => window.shots.destroy())
  await expect(page.locator('.kk-camera-layer')).toHaveCount(0)
})
