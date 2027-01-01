import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'
import { reference, resolverBytes } from '../tests/fixtures/resolver'
import { wardrobeCard } from '../tests/fixtures/wardrobe'

test('keeps mod-owned dye patterns out of stock editing across a resized save', async ({
  page,
}) => {
  await openRuntime(page)
  const data = wardrobeCard({ extension: resolverBytes([reference()]) })
  const result = await page.evaluate(async (data) => {
    const path = '/web/legacy/maker.js'
    const { loadMakerReferences, sharesMakerAssembly }: typeof import('../src/web/legacy/maker') =
      await import(path)
    const { Workspace, openFiles, run } = window.runtime
    const { signal } = new AbortController()
    const open = async (file: Blob) => {
      const { loaded, errors } = await openFiles(
        new Workspace(),
        [new File([file], 'Character.png')],
        signal,
      )
      if (errors.length) throw errors[0]!.cause
      return loaded[0]!
    }
    const asset = await open(new Blob([Uint8Array.from(data)]))
    const id = (n: number) => 'coordinate.5.clothes.0.colorInfo.' + n + '.pattern'
    const copy = (n: number) =>
      run({ kind: 'copy', source: asset.source, edits: [{ field: id(n), value: 201 }] }, signal)
    const rejected = await copy(0).then(
      () => false,
      (e) => String(e).includes('Unknown'),
    )
    const saved = await open((await copy(1)).copy)
    const read = async (a: typeof asset) => {
      const [owner] = await loadMakerReferences(a, signal)
      const ref = owner!.references[0]!
      return {
        version: owner!.version,
        slot: ref.slot,
        category: ref.category,
        local: ref.localSlot,
        guid: ref.guid,
        located: ref.range.token === a.source.token,
        offset: ref.range.offset,
        writable: a.fields.some((f) => f.id === id(0)),
        neighbor: a.fields.find((f) => f.id === id(1))?.value,
      }
    }
    const active = await sharesMakerAssembly(asset, saved, signal, {
      face: true,
      eyes: true,
      garmentColors: [{ part: 0 }],
      garmentPatterns: [37, 200, 201],
    })
    return { rejected, active, a: await read(asset), b: await read(saved) }
  }, Array.from(data))
  expect(result.rejected).toBe(true)
  expect(result.active).toBe(false)
  const common = {
    version: 3,
    slot: 37,
    category: 430,
    local: 100000432,
    guid: 'sample.fabric',
    located: true,
    writable: false,
  }
  expect(result.a).toMatchObject({ ...common, neighbor: 37 })
  expect(result.b).toEqual({ ...common, neighbor: 201, offset: result.a.offset + 1 })
})
