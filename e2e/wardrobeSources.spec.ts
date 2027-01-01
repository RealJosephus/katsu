import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'
import { textureArchive } from '../tests/assets/textureFixture'
import { archive } from '../tests/assets/archive'
import { wardrobeSheet, patternSheet } from '../tests/fixtures/wardrobePackage'
import { samplePreview } from '../tests/fixtures/kk'

test('resolves external wardrobe textures, requires a source choice and opens redirects through the worker', async ({
  page,
}) => {
  await openRuntime(page)
  const path = 'abdata/cloth/pattern.bundle'
  function pack(id: string, members: Parameters<typeof archive>[0]) {
    return archive([
      {
        name: 'manifest.xml',
        bytes: Buffer.from('<manifest schema-ver="1"><guid>' + id + '</guid></manifest>'),
      },
      ...members,
    ]).bytes
  }
  function texture(r: number) {
    return Buffer.from(
      textureArchive(undefined, { type: 4, count: 1, pixels: Buffer.alloc(64, r) }, 'Internal', [
        ['icons/Symbol.png', 3n],
        ['labels/dual.png', 2n],
        ['patches/dual.tga', 3n],
      ]),
    )
  }
  const owner = pack('owner', [
    {
      name: wardrobeSheet,
      bytes: patternSheet(
        '5,Patch,cloth/pattern.bundle,Symbol,icons/picture.unity3d,Thumb\n6,Patch,cloth/pattern.bundle,Dual,0,0',
      ),
    },
  ])
  const other = pack('exports', [
    { name: path, bytes: texture(18), method: 8 },
    { name: 'abdata/icons/picture/Thumb.png', bytes: Buffer.from(samplePreview()) },
  ])
  const result = await page.evaluate(
    async ({ data, path }) => {
      const module = '/web/legacy/maker.js'
      const {
        WardrobeIndex,
        createMakerWardrobeSources,
        loadMakerWardrobePackage,
      }: typeof import('../src/web/legacy/maker') = await import(module)
      const { openFiles, Workspace } = window.runtime
      const { signal } = new AbortController()
      const { loaded, errors } = await openFiles(
        new Workspace(),
        data.map(
          (v, i) =>
            new File([Uint8Array.from(v)], ['Owner.zipmod', 'Other.zipmod', 'pattern.bundle'][i]!),
        ),
        signal,
      )
      if (errors.length) throw errors[0]!.cause
      const a = loaded[0]!,
        b = loaded[1]!,
        c = loaded[2]!
      const index = new WardrobeIndex([await loadMakerWardrobePackage(a, signal)])
      const row = index.resolve({ guid: 'owner', category: 430, slot: 5 })
      const registration = row.candidates[0]!
      const sources = createMakerWardrobeSources([a, b], [{ path, asset: c }])
      const match = await sources.resolve(registration, 'main', signal)
      const reject = async (task: Promise<unknown>) => {
        try {
          await task
          return 'accepted'
        } catch (e) {
          return String(e)
        }
      }
      const ambiguity = await reject(sources.open(registration, 'main', signal))
      const stale = await reject(
        sources.open(registration, 'main', signal, { ...b.source, version: 'changed' }),
      )
      const aborted = await reject(sources.open(registration, 'main', AbortSignal.abort()))
      const choices = []
      for (const item of match.candidates) {
        const image = await sources.texture(
          registration,
          'main',
          false,
          signal,
          item.provider.source,
        )
        if (image.kind !== 'texture') throw Error('Expected texture')
        choices.push([
          image.binding.provider.source.guid ?? null,
          String(image.object.pathId),
          image.object.texture.pixels[0],
        ])
      }
      const icon = await sources.texture(registration, 'thumbnail', false, signal)
      const dual = index.resolve({ guid: 'owner', category: 430, slot: 6 }).candidates[0]!
      const bySource = await sources.resolve(dual, 'main', signal, b.source)
      const staleMember = structuredClone(bySource.candidates[0]!)
      Object.assign(staleMember.provider.member!.record, { version: 'old' })
      const nested = await reject(sources.open(dual, 'main', signal, staleMember))
      const keys = []
      for (const binding of bySource.candidates) {
        const selected = await sources.texture(dual, 'main', true, signal, structuredClone(binding))
        if (selected.kind !== 'texture') throw Error('Missing selected object')
        keys.push([selected.object.key, String(selected.object.pathId), selected.object.objectName])
      }
      const unique = await createMakerWardrobeSources([a, b], []).resolve(
        registration,
        'main',
        signal,
      )
      return {
        owner: row.status,
        status: match.status,
        ambiguity,
        stale,
        aborted,
        choices,
        icon: icon.kind,
        bySource: bySource.status,
        nested,
        keys,
        unique: unique.status,
      }
    },
    { data: [owner, other, texture(83)].map((t) => Array.from(t)), path },
  )
  expect(result).toEqual({
    owner: 'unavailable',
    status: 'ambiguous',
    bySource: 'ambiguous',
    nested: expect.stringMatching(/unavailable/),
    keys: [
      ['labels/dual.png', '2', 'Internal'],
      ['patches/dual.tga', '3', 'Other'],
    ],
    ambiguity: expect.stringMatching(/ambiguous/),
    stale: expect.stringMatching(/version/),
    aborted: expect.stringMatching(/AbortError/),
    choices: [
      ['exports', '3', 18],
      [null, '3', 83],
    ],
    icon: 'image',
    unique: 'resolved',
  })
})
