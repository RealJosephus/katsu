import { expect, test, type Page } from '@playwright/test'
import { sceneFixture } from '../tests/assets/sceneFixture'
import { openRuntime } from './browser'
import { geometry } from './geometry'

async function wings(page: Page) {
  await openRuntime(page)
  const scene = await geometry(page, 'Wings.unity3d', sceneFixture().bundle)
  expect(scene.summary).toEqual({
    format: 'unity',
    parts: 2,
    vertices: 10,
    triangles: 4,
    sections: 4,
  })
  return scene
}

test('one file worker reads geometry and the object table without a GPU or Wasm', async ({
  page,
}) => {
  const readers: string[] = []
  const requests: string[] = []
  page.context().on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('.wasm')) requests.push(request.url())
  })
  page.on('worker', (worker) => {
    if (worker.url().includes('file.worker')) readers.push(worker.url())
  })
  await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }))
  const scene = await wings(page)
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await scene.handle.evaluate((g) => g.start())).toBe(false)
  }
  expect(await scene.handle.evaluate((g) => g.objects())).toBe(9)
  expect(readers).toHaveLength(1)
  expect(requests).toEqual([])
  await scene.close(false)
})

test('pick mirrored wings, edit the shared hinge and restore a live pose across device loss', async ({
  page,
}) => {
  test.setTimeout(120000)
  const scene = await wings(page)
  if (!(await scene.start())) return scene.close(false)
  const { handle, canvas } = scene
  const initial = await handle.evaluate((g) => g.draw())
  async function checkCorners() {
    const box = await canvas.boundingBox()
    if (!box) throw new Error('Canvas is not visible')
    for (const x of [0, box.width - 1]) {
      for (const y of [0, box.height - 1]) {
        await page.mouse.click(box.x + x, box.y + y)
        expect(await handle.evaluate((g) => g.lastPixel())).toEqual([x, y])
      }
    }
  }
  const pick = (x: number, y: number) => scene.pick(x / (3.9 * 1.14), (y - 0.15) / (3.9 * 1.14))
  const right = {
    objectId: 3,
    depth: 0.5,
    renderer: '902',
    surface: { part: 1, section: 0 },
    hit: { triangle: 0 },
  }
  const left = {
    objectId: 2,
    depth: 0.5,
    material: '21',
    surface: { part: 0, section: 1 },
    hit: { triangle: 0 },
  }
  await checkCorners()
  expect(await pick(0.8, 0.7)).toMatchObject(right)
  expect(await pick(-0.8, -0.5)).toMatchObject(left)
  expect(await pick(0, 0.15)).toBeNull()

  const edit = await handle.evaluate((g) => {
    const id = g.parts[0]!.rig.bones[0]!
    const shared = g.parts[1]!.rig.bones[1]!
    g.pose.weight(0, 0, 75)
    g.pose.rotate(id, [0, 0, 20])
    return {
      shared: shared === id,
      angle: g.pose.getRotation(shared)[2],
      weights: g.parts.map((_, i) => g.pose.getWeight(i, 0)),
    }
  })
  expect(edit).toEqual({ shared: true, angle: 20, weights: [75, 0] })
  const posed = await handle.evaluate((g) => g.draw())
  expect(posed).not.toEqual(initial)
  const isolated = await handle.evaluate((g) => g.draw({ mode: 'sections', solo: 0, selected: 0 }))
  expect(isolated).not.toEqual(posed)
  expect(await pick(0.8, 0.7)).toBeNull()
  const camera = await handle.evaluate((g) => g.orbitAndZoom())
  expect(camera.yaw).toBeCloseTo(0.128, 8)
  expect(camera.extent).toBeCloseTo(3.9 * 0.57 * 0.8, 5)
  const before = await handle.evaluate((g) => g.draw())
  expect(before).not.toEqual(isolated)
  expect(await handle.evaluate((g) => g.draw())).toEqual(before)
  // Compare compositor output independently from the raw GPU texture.
  const capture = async () => {
    await canvas.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    )
    return canvas.screenshot()
  }
  const presented = await capture()
  expect(presented.equals(await capture())).toBe(true)
  expect(await handle.evaluate((g) => g.start(true))).toBe(true)
  const after = await handle.evaluate(async (g) => ({
    angle: g.pose.getRotation(g.parts[0]!.rig.bones[0]!)[2],
    weight: g.pose.getWeight(0, 0),
    image: await g.draw(),
  }))
  expect(after).toEqual({ angle: 20, weight: 75, image: before })
  expect(await handle.evaluate((g) => g.draw())).toEqual(before)
  await expect.poll(async () => presented.equals(await capture())).toBe(true)
  expect(presented.equals(await capture())).toBe(true)
  const reset = await handle.evaluate(async (g) => {
    g.pose.reset()
    return {
      angle: g.pose.getRotation(g.parts[0]!.rig.bones[0]!)[2],
      weight: g.pose.getWeight(0, 0),
      image: await g.draw(),
    }
  })
  expect(reset).toMatchObject({ angle: 0, weight: 0 })
  expect(reset.image).not.toEqual(before)
  await expect.poll(async () => presented.equals(await capture())).toBe(false)
  expect(
    await handle.evaluate(async (g) => {
      await g.fit()
      return g.draw({ mode: 'lit', solo: null, selected: 0 })
    }),
  ).toEqual(initial)
  expect(await pick(0.8, 0.7)).toMatchObject(right)
  await page.setViewportSize({ width: 375, height: 812 })
  await handle.evaluate(async (g) => {
    g.resize()
    await g.draw()
  })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375)
  await checkCorners()
  expect(await pick(-0.8, -0.5)).toMatchObject(left)
  await scene.close(true)
})
