import { neckFixture } from '../tests/assets/neckFixture'
import { test, expect } from '@playwright/test'
import { patternMenus } from '../tests/assets/patternFixture'
import { gazeFixture } from '../tests/assets/gazeFixture'
import { trackingCard } from '../tests/fixtures/kk'
import { openRuntime } from './browser'

test('loads tracking rows and saves their linked status values through the worker', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async ({ data, menu, expected }) => {
      const { snapshot, Workspace, run, changes, openFiles } = window.runtime
      const path = '/web/legacy/maker.js'
      const { loadMakerTracking, sharesMakerAssembly }: typeof import('../src/web/legacy/maker') =
        await import(path)
      const w = new Workspace()
      const signal = new AbortController().signal
      const tables = await loadMakerTracking(
        new File([Uint8Array.from(menu)], 'customscenelist.unity3d'),
        signal,
      )
      const { loaded } = await openFiles(
        w,
        [new File([Uint8Array.from(data)], 'Input.png')],
        signal,
      )
      const a = loaded[0]!
      // The test archive reverses the order of the eye menu.
      const gaze = tables.eyes[5]!,
        head = tables.neck[7]!
      w.commitFields([
        { field: 'status.eyesLook', value: gaze.id },
        { field: 'status.eyesTargetRate', value: 0.375 },
        { field: 'status.neckLook', value: head.id },
        { field: 'status.neckTargetRate', value: 0.625 },
      ])
      const edits = changes(w.selected!)
      w.undo()
      const restored = changes(w.selected!)
      w.redo()
      const { copy } = await run(
        { kind: 'copy', source: a.source, edits: changes(w.selected!) },
        signal,
      )
      const bytes = new Uint8Array(await copy.arrayBuffer())
      const { asset } = await run(
        { kind: 'open', source: snapshot(copy), name: 'Saved.png' },
        signal,
      )
      return {
        gaze,
        head,
        restored,
        exact: bytes.length === expected.length && bytes.every((x, i) => x === expected[i]),
        reopened: edits.map((e) => asset.fields.find((f) => f.id === e.field)?.value),
        shared: await sharesMakerAssembly(a, asset, signal, {
          face: true,
          eyes: true,
          foreground: true,
        }),
      }
    },
    {
      data: Array.from(trackingCard()),
      menu: Array.from(patternMenus()),
      expected: Array.from(
        trackingCard({
          eyesTargetType: 4,
          eyesTargetAngle: 135,
          eyesTargetRate: 0.375,
          neckLookPtn: 1,
          neckTargetType: 6,
          neckTargetAngle: 225,
          neckTargetRate: 0.625,
        }),
      ),
    },
  )
  expect(result).toEqual({
    gaze: { id: 4, label: 'Track 4', pattern: 1, target: 4, adjustable: true },
    head: { id: 7, label: 'Track 7', pattern: 1, target: 6, adjustable: true },
    restored: [],
    exact: true,
    reopened: [4, 0.375, 7, 0.625],
    shared: false,
  })
})

test('resolves gaze limits and both eye transforms through the worker', async ({ page }) => {
  await openRuntime(page)
  const result = await page.evaluate(async (data) => {
    const path = '/web/legacy/maker.js'
    const { loadMakerGaze, makerGazeRates }: typeof import('../src/web/legacy/maker') =
      await import(path)
    const source = new File([Uint8Array.from(data)], 'oo_base.unity3d')
    const rig = await loadMakerGaze(source, new AbortController().signal)
    return {
      ids: [rig.root.id, rig.right.id].map(String),
      first: makerGazeRates(rig.states[0]!.limits, -4, 4, -5),
      last: makerGazeRates(rig.states[3]!.limits, 19, -19, 7.5),
    }
  }, Array.from(gazeFixture()))
  expect(result).toEqual({
    ids: ['9007199254740993', '-9007199254740995'],
    first: { left: 0, right: 0, vertical: 0.25 },
    last: { left: 1, right: -1, vertical: -0.75 },
  })
})

test('selects only the high-detail neck controller through the worker', async ({ page }) => {
  await openRuntime(page)
  const result = await page.evaluate(async (data) => {
    const path = '/web/legacy/maker.js'
    const { loadMakerNeck }: typeof import('../src/web/legacy/maker') = await import(path)
    const source = new File([Uint8Array.from(data)], 'oo_base.unity3d')
    const rig = await loadMakerNeck(source, new AbortController().signal)
    return [String(rig.neck.id), rig.aim.path, rig.states[1]!.speed, rig.curve[0]!.outTangent]
  }, Array.from(neckFixture()))
  expect(result).toEqual([
    '9007199254741102',
    ['p_cf_body_bone', 'spine', 'neck', 'head', 'scale', 'aim'],
    4,
    2,
  ])
})
