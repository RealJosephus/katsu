import { test, expect } from '@playwright/test'
import { fin } from '../tests/formats/pmx/fin'
import { openRuntime } from './browser'
import { geometry } from './geometry'

test('picks PMX material ranges and rebuilds a posed mix of SDEF, QDEF and BDEF', async ({
  page,
}) => {
  test.setTimeout(120000)
  await openRuntime(page)
  const scene = await geometry(page, 'Fin.pmx', fin().bytes)
  expect(scene.summary).toEqual({ format: 'pmx', parts: 1, vertices: 4, triangles: 2, sections: 2 })
  const { handle } = scene
  expect(await handle.evaluate((g) => Array.from(g.parts[0]!.mesh.deforms!))).toEqual([3, 0, 4, 0])
  if (!(await scene.start())) return scene.close(false)
  const initial = await handle.evaluate((g) => g.draw())
  for (const [x, section] of [
    [0.12, 1],
    [-0.12, 0],
  ] as const) {
    expect(await scene.pick(x, 0)).toMatchObject({
      objectId: section + 1,
      material: String(section),
      surface: { part: 0, section },
      hit: { triangle: 0 },
    })
  }
  const posed = await handle.evaluate((g) => {
    g.pose.weight(0, 0, 1.25)
    g.pose.rotate(0n, [0, 0, 26])
    return g.draw()
  })
  expect(posed).not.toEqual(initial)
  expect(await handle.evaluate((g) => g.start(true))).toBe(true)
  expect(
    await handle.evaluate(async (g) => ({
      angle: g.pose.getRotation(0n)[2],
      weight: g.pose.getWeight(0, 0),
      image: await g.draw(),
    })),
  ).toEqual({ angle: 26, weight: 1.25, image: posed })
  expect(
    await handle.evaluate((g) => {
      g.pose.reset()
      return g.draw()
    }),
  ).toEqual(initial)
  await scene.close(true)
})
