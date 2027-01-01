import { expect, test } from '@playwright/test'
import { sampleOutfit } from '../tests/fixtures/outfit'
import { wardrobeCard, wardrobeCoordinate } from '../tests/fixtures/wardrobe'
import { openRuntime } from './browser'

test('reads a four-outfit KKS wardrobe without enabling KK-only edits', async ({ page }) => {
  await openRuntime(page)
  const bytes = wardrobeCard({
    edition: 'KKS',
    count: 4,
    transforms: true,
    status: { coordinateType: 3 },
  })
  const result = await page.evaluate(async (data) => {
    const path = '/web/legacy/maker.js'
    const { loadMakerWardrobe }: typeof import('../src/web/legacy/maker') = await import(path)
    const { Workspace, openFiles } = window.runtime
    const { signal } = new AbortController()
    const file = new File([Uint8Array.from(data)], 'Character.png')
    const { loaded, errors } = await openFiles(new Workspace(), [file], signal)
    if (errors.length) throw errors[0]!.cause
    const asset = loaded[0]!
    const saved = await loadMakerWardrobe(asset, signal)
    if (saved.format !== 'card') throw new Error('Expected character')
    const active = saved.outfits[saved.status.coordinateType]!
    const group = active.clothes.parts[8]!.colorInfo[3]!
    return {
      edition: saved.edition,
      count: saved.outfits.length,
      activeId: active.clothes.parts[8]!.id,
      offset: group.offset,
      rotate: group.rotate,
      writable: asset.fields.filter((f) => f.id.startsWith('coordinate.')).length,
    }
  }, Array.from(bytes))
  expect(result).toEqual({
    edition: 'KKS',
    count: 4,
    activeId: 308,
    offset: [0.125, -0.75],
    rotate: 0.375,
    writable: 0,
  })
})

test('reads saved outfit slots in the worker and keeps source ranges separate after edits', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async ({ card, single }) => {
      const path = '/web/legacy/maker.js'
      const { loadMakerWardrobe }: typeof import('../src/web/legacy/maker') = await import(path)
      const { Workspace, openFiles, changes, run } = window.runtime
      const { signal } = new AbortController()
      const workspace = new Workspace()
      const open = async (file: Blob) => {
        const { loaded, errors } = await openFiles(
          workspace,
          [new File([file], 'Saved.png')],
          signal,
        )
        if (errors.length) throw errors[0]!.cause
        return loaded[0]!
      }
      const original = await open(new Blob([Uint8Array.from(card)]))
      const source = await loadMakerWardrobe(original, signal)
      if (source.format !== 'card') throw new Error('Expected character')
      workspace.commitFields([{ field: 'coordinate.5.clothes.8.colorInfo.3.pattern', value: 201 }])
      const { copy } = await run(
        { kind: 'copy', source: original.source, edits: changes(workspace.selected!) },
        signal,
      )
      const saved = await open(copy)
      const updated = await loadMakerWardrobe(saved, signal)
      const outfit = await loadMakerWardrobe(
        await open(new Blob([Uint8Array.from(single)])),
        signal,
      )
      if (outfit.format !== 'outfit') throw new Error('Expected outfit')
      const index = source.status.coordinateType
      const before = source.outfits[index]!,
        after = updated.outfits[index]!
      const stop = AbortSignal.abort()
      const aborted = await loadMakerWardrobe(saved, stop).then(
        () => false,
        (e) => e === stop.reason,
      )
      return {
        index,
        aborted,
        flags: source.status.showAccessory.length,
        patterns: [before, after].map((o) => o.clothes.parts[8]!.colorInfo[3]!.pattern),
        ranges: [
          before.range.token === original.source.token,
          after.range.token === saved.source.token,
          before.range.token !== after.range.token,
        ],
        shift: updated.outfits[6]!.range.offset - source.outfits[6]!.range.offset,
        sentinel: outfit.outfits[0].accessory.parts[1]!.type,
        name: outfit.name,
        movement: outfit.outfits[0].accessory.parts[1]!.addMove[1][0],
      }
    },
    { card: Array.from(wardrobeCard()), single: Array.from(sampleOutfit(wardrobeCoordinate(1))) },
  )
  expect(result).toEqual({
    index: 5,
    aborted: true,
    flags: 512,
    patterns: [37, 201],
    ranges: [true, true, true],
    shift: 1,
    sentinel: -1,
    name: 'Travel',
    movement: [3.25, -3.125, 0.5],
  })
})
