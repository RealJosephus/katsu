import { test, expect } from '@playwright/test'
import { kite } from '../tests/formats/vrm/kite'
import { openRuntime } from './browser'
import { geometry } from './geometry'

for (const legacy of [false, true])
  test(
    'faces a ' +
      (legacy ? 'legacy' : 'current') +
      ' VRM and shares node edits across its primitives',
    async ({ page }) => {
      test.setTimeout(120000)
      await openRuntime(page)
      const scene = await geometry(page, 'Kite.vrm', kite(legacy).bytes())
      expect(scene.summary).toEqual({
        format: 'vrm',
        parts: 2,
        vertices: 8,
        triangles: 2,
        sections: 2,
      })
      const { handle } = scene
      const read = () =>
        handle.evaluate((g) =>
          g.parts.map(({ rig }, i) => ({
            weight: g.pose.getWeight(i, 0),
            angle: g.pose.getRotation(rig.bones[0]!)[2],
          })),
        )
      const defaults = await read()
      expect(defaults).toEqual([
        { weight: 0.5, angle: 0 },
        { weight: 0.5, angle: 0 },
      ])
      if (!(await scene.start())) return scene.close(false)
      const initial = await handle.evaluate((g) => g.draw())
      const part = legacy ? 0 : 1
      expect(await scene.pick(0.1, 0)).toMatchObject({
        objectId: part + 1,
        surface: { part, section: 0 },
        hit: { triangle: 0 },
      })
      const posed = await handle.evaluate((g, part) => {
        g.pose.weight(part, 0, 0.375)
        g.pose.rotate(g.parts[part]!.rig.bones[0]!, [0, 0, 20])
        return g.draw()
      }, part)
      expect(posed).not.toEqual(initial)
      const edited = [
        { weight: 0.375, angle: 20 },
        { weight: 0.375, angle: 20 },
      ]
      expect(await read()).toEqual(edited)
      expect(await handle.evaluate((g) => g.start(true))).toBe(true)
      expect(await read()).toEqual(edited)
      expect(await handle.evaluate((g) => g.draw())).toEqual(posed)
      await handle.evaluate((g, peer) => g.pose.weight(peer, 0, 0.65), 1 - part)
      expect((await read()).map((p) => p.weight)).toEqual([Math.fround(0.65), Math.fround(0.65)])
      expect(await handle.evaluate((g) => g.draw())).not.toEqual(posed)
      expect(
        await handle.evaluate((g) => {
          g.pose.reset()
          return g.draw()
        }),
      ).toEqual(initial)
      expect(await read()).toEqual(defaults)
      await scene.close(true)
    },
  )
