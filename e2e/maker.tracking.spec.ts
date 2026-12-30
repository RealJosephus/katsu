import { test, expect } from '@playwright/test'
import { patternMenus } from '../tests/assets/patternFixture'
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
