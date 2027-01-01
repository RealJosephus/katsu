import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'
import { reference, resolverBytes } from '../tests/fixtures/resolver'
import { wardrobeCard } from '../tests/fixtures/wardrobe'
import { wardrobeArchive } from '../tests/fixtures/wardrobePackage'

test('follows a saved pattern to the selected ZIP member through the real file workers', async ({
  page,
}) => {
  await openRuntime(page)
  const card = wardrobeCard({ extension: resolverBytes([reference()]) })
  const archive = wardrobeArchive()
  const result = await page.evaluate(
    async ({ card, archive }) => {
      const path = '/web/legacy/maker.js'
      const {
        WardrobeIndex,
        loadMakerReferences,
        loadMakerWardrobe,
        loadMakerWardrobePackage,
      }: typeof import('../src/web/legacy/maker') = await import(path)
      const { openFiles, Workspace, run } = window.runtime
      const { signal } = new AbortController()
      const { loaded, errors } = await openFiles(
        new Workspace(),
        [
          new File([Uint8Array.from(card)], 'Character.png'),
          new File([Uint8Array.from(archive)], 'Wardrobe.zipmod'),
        ],
        signal,
      )
      if (errors.length) throw errors[0]!.cause
      const owner = loaded.find((a) => a.format === 'card')!
      const pkg = loaded.find((a) => a.format === 'zip')!
      const wardrobe = await loadMakerWardrobe(owner, signal)
      const references = await loadMakerReferences(owner, signal)
      const entry = await loadMakerWardrobePackage(pkg, signal)
      const [before] = new WardrobeIndex([]).inspect(wardrobe, references)
      const [link] = new WardrobeIndex([entry]).inspect(wardrobe, references)
      if (before?.status !== 'matched' || link?.status !== 'matched')
        throw new Error('Unlinked reference')
      const { table, row } = link.resolution.candidates[0]!
      const target = row.main.member!
      const { size } = await run(
        { kind: 'checkMember', source: pkg.source, ordinal: target.ordinal, offset: target.offset },
        signal,
      )
      return {
        before: before.resolution.status,
        after: link.resolution.status,
        field: link.field,
        category: table.category,
        line: row.line,
        asset: row.main.asset,
        owner: table.record.token === pkg.source.token && target.record.token === pkg.source.token,
        length: size,
      }
    },
    { card: Array.from(card), archive: Array.from(archive) },
  )
  expect(result).toEqual({
    before: 'missing',
    after: 'registered',
    field: { outfit: 5, part: 0, kind: 'pattern', layer: 0, category: 430, saved: 37 },
    category: 430,
    line: 5,
    asset: 'weave',
    owner: true,
    length: 300000,
  })
})
