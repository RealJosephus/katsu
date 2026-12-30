import { expect, it } from 'vitest'
import { inspectFile, prepareCopy } from '../../src/document/files'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { bindLookControls } from '../../src/document/makerTracking'
import { Workspace } from '../../src/document/workspace'
import { lookLabels, lookSetting, type LookPart } from '../../src/formats/kk/tracking'
import { snapshot } from '../../src/io/patch'
import { trackingCard } from '../fixtures/kk'

const pupils = {
  pupilX: 0.25,
  pupilY: 0.5,
  pupilWidth: 0.375,
  pupilHeight: 0.625,
  hlUpY: 0.125,
  hlDownY: 0.875,
}
const live = { face: true, eyes: true, pupils: true, tracking: true }
function card(overrides: Record<string, unknown> = {}, edition: 'KK' | 'KK SP' = 'KK') {
  return snapshot(new Blob([trackingCard({ eyesYure: false, ...overrides }, edition, pupils)]))
}
function menu(part: LookPart) {
  return lookLabels[part]
    .map((label, id) => {
      const { pattern, target } = lookSetting(part, id)
      return { id, label, pattern, target, adjustable: target !== 0 }
    })
    .reverse()
}
const menus = { eyes: menu('eyes'), neck: menu('neck') }
for (const edition of ['KK', 'KK SP'] as const) {
  it(
    'only reuses a complete ' + edition + ' assembly for linked look edits and known live fields',
    async () => {
      const source = card({}, edition)
      const edits = [
        { field: 'status.neckLook', value: 8 },
        { field: 'status.eyesLook', value: 3 },
        { field: 'status.neckTargetRate', value: 0.875 },
        { field: 'status.eyesTargetRate', value: 0.125 },
        { field: 'face.pupilY', value: 0.25 },
        { field: 'status.eyesBlink', value: 0 },
      ]
      const { copy } = await prepareCopy(source, edits)
      const saved = snapshot(copy)
      expect(await matchesMakerAssembly(source, saved, undefined, live)).toBe(true)
      expect(await matchesMakerAssembly(saved, source, undefined, live)).toBe(true)
      for (const key of Object.keys(live))
        expect(
          await matchesMakerAssembly(source, saved, undefined, { ...live, [key]: false }),
        ).toBe(false)
      const changed = new Uint8Array(await copy.arrayBuffer())
      changed[changed.length - 1] = 0
      expect(
        await matchesMakerAssembly(source, snapshot(new Blob([changed])), undefined, live),
      ).toBe(false)
      for (const change of [
        { eyesYure: true },
        { eyesLookPtn: 4 },
        { neckTargetRate: undefined },
        { neckTargetAngle: 135 },
      ]) {
        const bad = card(change, edition)
        expect(await matchesMakerAssembly(bad, bad, undefined, live)).toBe(false)
      }
    },
  )
}

it('reads edits and transient amounts by field identity, independent of display order', async () => {
  const source = card(),
    asset = await inspectFile(source, 'current.png')
  const controls = bindLookControls(asset, menus)
  const w = new Workspace()
  w.add([asset])
  expect(controls.select(w)).toEqual({ eyes: 0, neck: 0, eyesRate: 1, neckRate: 1 })
  expect(controls.fields.neck.menu[0]!.id).toBe(10)
  w.commitFields([
    { field: 'status.eyesLook', value: 5 },
    { field: 'status.neckLook', value: 10 },
  ])
  w.begin('status.eyesTargetRate')
  w.move(0.125)
  expect(controls.select(w)).toEqual({ eyes: 5, neck: 10, eyesRate: 0.125, neckRate: 1 })
  w.cancel()
  expect(controls.select(w).eyesRate).toBe(1)
  w.undo()
  expect(controls.select(w).eyes).toBe(0)
  w.redo()
  expect(controls.select(w).neck).toBe(10)
  expect(() => controls.select(new Workspace())).toThrow(/Unbound/)
  const broken = await inspectFile(card({ eyesLookPtn: 0 }), 'broken.png')
  expect(() => bindLookControls(broken, menus)).toThrow(/Incomplete/)
  expect(() => bindLookControls(asset, { ...menus, eyes: menus.eyes.slice(1) })).toThrow(
    /Incomplete/,
  )
  expect(() =>
    bindLookControls(asset, {
      ...menus,
      neck: menus.neck.map((x) => ({ ...x, adjustable: true })),
    }),
  ).toThrow(/command/)
})
