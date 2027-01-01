import { expect, test } from '@playwright/test'
import { sampleOutfit } from '../tests/fixtures/outfit'
import { wardrobeCard, wardrobeCoordinate } from '../tests/fixtures/wardrobe'
import { openRuntime } from './browser'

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
