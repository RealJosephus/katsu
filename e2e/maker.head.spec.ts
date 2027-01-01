import { expect, test } from '@playwright/test'
import { headFixture, headMasks, selection } from '../tests/assets/headFixture'
import { openRuntime } from './browser'

test('keeps the active prefab, expression targets and curve buffers together through the worker', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async ({ masks, head, choices }) => {
      const path = '/web/legacy/maker.js'
      const { loadMakerHeadRig }: typeof import('../src/web/legacy/maker') = await import(path)
      const source = new File([Uint8Array.from(head)], 'bo_head_50.unity3d')
      const axes = new File([Uint8Array.from(masks)], 'customshape.unity3d')
      const { signal } = new AbortController()
      const rows = []
      for (const choice of choices) {
        const rig = await loadMakerHeadRig(axes, source, choice, signal)
        const binding = rig.curves.bindings[0]!
        rows.push([
          rig.id,
          Number(rig.root.pathId),
          Number(rig.animation.pathId),
          rig.hierarchy.nodes.get(rig.joints.get(binding.name)!)!.name,
          rig.curves.tracks.get(binding.name) === binding.keys,
          binding.keys[0],
          Number(rig.face.targets[0]!.objectId),
          rig.face.targets[0]!.positions.length > 0,
        ])
      }
      const failures = []
      for (const action of [
        () => loadMakerHeadRig(source, axes, choices[0]!, signal),
        () => loadMakerHeadRig(axes, source, { ...choices[0]!, shape: choices[1]!.shape }, signal),
        () => loadMakerHeadRig(axes, source, choices[0]!, AbortSignal.abort()),
      ]) {
        try {
          await action()
        } catch (e) {
          failures.push(String(e))
        }
      }
      return { rows, failures }
    },
    {
      masks: [...headMasks()],
      head: [...headFixture()],
      choices: [selection(200), selection(201)],
    },
  )
  expect(result.rows).toEqual([
    [200, 200000, 1, 'joint0', true, 2, 200001, true],
    [201, 201000, 2, 'joint0', true, 3, 201001, true],
  ])
  expect(result.failures).toEqual([
    expect.stringContaining('matching head archive'),
    expect.stringContaining('head selection'),
    expect.stringContaining('AbortError'),
  ])
})
