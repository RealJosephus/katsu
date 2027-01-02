import { expect, test } from '@playwright/test'
import { bodyMaterialFixture, bodyTongueFixture } from '../tests/assets/bodyTongueFixture'
import { skeletonFixture } from '../tests/assets/skeletonFixture'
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

test('transfers the body, shadow caster and tongue from a single prefab read', async ({ page }) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async ({ prefab, bones }) => {
      const path = '/web/legacy/maker.js'
      const {
        loadMakerBodyRig,
        loadMakerSkeleton,
        bindMakerBodySkin,
      }: typeof import('../src/web/legacy/maker') = await import(path)
      const file = (bytes: number[]) => new File([Uint8Array.from(bytes)], 'oo_base.unity3d')
      const signal = new AbortController().signal
      const { skin, tongue } = await loadMakerBodyRig(file(prefab), 0, true, signal)
      const skeleton = await loadMakerSkeleton(file(bones), signal)
      const bound = bindMakerBodySkin(skin, skeleton)
      return {
        shared: skin.hierarchy === tongue.hierarchy,
        positions: [
          bound.sample(0).positions,
          bound.shadow.geometry.positions,
          tongue.parts[0]!.mesh.positions,
        ].map((p) => p.length),
        slots: bound.skin.geometry.bones.map((i) => skeleton.nodes[i]!.name),
        depth: [...bound.shadow.indices],
        images: tongue.materials.get(tongue.parts[0]!.rig.rendererId)![0]!.images[0]!.texture.pixels
          .byteLength,
      }
    },
    { prefab: [...bodyTongueFixture(undefined, true)], bones: [...skeletonFixture()] },
  )
  expect(result).toEqual({
    shared: true,
    positions: [15, 15, 15],
    slots: ['cf_s_head', 'cf_j_tang_01', 'cf_j_root'],
    depth: [0, 1, 2, 2, 4, 3],
    images: 8,
  })
})

test('preserves local and external body images across one worker transfer', async ({ page }) => {
  await openRuntime(page)
  const rows = await page.evaluate(
    async ({ prefab, dependency }) => {
      const path = '/web/legacy/maker.js'
      const { loadMakerBodyRig }: typeof import('../src/web/legacy/maker') = await import(path)
      const base = new File([Uint8Array.from(prefab)], 'oo_base.unity3d')
      const archive = new File([Uint8Array.from(dependency)], 'mm_base.unity3d')
      const signal = new AbortController().signal
      const results = []
      for (const compressed of [true, false]) {
        const { skin, tongue } = await loadMakerBodyRig(base, 0, compressed, signal, [archive])
        const [main, shadow] = skin.parts.map((p) => skin.materials!.get(p.rig.rendererId)![0]!)
        const local = tongue.materials.get(tongue.parts[0]!.rig.rendererId)![0]!
        results.push([
          shadow === local,
          main!.images[0] === main!.images[2],
          ...[main!, shadow!].map((m) => [...m.images[0]!.texture.pixels.subarray(0, 4)]),
        ])
      }
      return results
    },
    { prefab: [...bodyTongueFixture(undefined, true)], dependency: [...bodyMaterialFixture()] },
  )
  expect(rows).toEqual([
    [true, true, [0, 248, 0, 0], [224, 7, 0, 0]],
    [true, true, [255, 0, 0, 255], [0, 255, 0, 255]],
  ])
})
