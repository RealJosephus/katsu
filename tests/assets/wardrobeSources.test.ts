import { expect, it } from 'vitest'
import { WardrobeSources } from '../../src/assets/wardrobeSources'
import { readWardrobePackage } from '../../src/assets/wardrobePackage'
import { readZipDirectory } from '../../src/assets/zip'
import { memorySource } from '../../src/io/source'
import { archive } from './archive'
import { wardrobeSheet } from '../fixtures/wardrobePackage'

const path = 'abdata/shared/cloth.unity3d'
const png = 'abdata/shared/cloth/Blue.png'
const base = { path, source: { token: 'base', version: '1', size: 9000 } }
const { signal } = new AbortController()
const key = 'exports/blue.prefab'
const pathId = 2n ** 60n + 13n
function directory(classId: number | null = 1) {
  return { ordinal: 2, entries: [{ classId, key, pathId, fileId: 0 }] }
}
async function pack(guid: string, entries: Parameters<typeof archive>[0] = []) {
  const data = memorySource(
    archive([
      {
        name: 'manifest.xml',
        bytes: Buffer.from('<manifest schema-ver="1"><guid>' + guid + '</guid></manifest>'),
      },
      ...entries,
    ]).bytes,
  )
  const { lists, manifest } = await readWardrobePackage(data)
  return { lists, source: manifest.package, members: (await readZipDirectory(data)).entries }
}
async function owner(entries: Parameters<typeof archive>[0] = []) {
  const sheet = Buffer.from(
    '105\n1\n\nID,Name,MainAB,MainData,ThumbAB,ThumbTex\n5,Gown,shared\\cloth.unity3d,Blue,shared/cloth.unity3d,Blue\n6,Missing,0,0,0,0',
  )
  const a = await pack('owner', [{ name: wardrobeSheet, bytes: sheet }, ...entries])
  const table = a.lists[0]!
  return { a, r: { source: a.source, table, row: table.rows[0]! } }
}

async function maskOwner(entries: Parameters<typeof archive>[0] = []) {
  const bytes = Buffer.from(
    '105\n1\n\nID,Sex,OverBodyMaskAB,OverBodyMask,OverBodyMask,OverBraMaskAB,OverBraMask\n' +
      '7,3,shared/cloth.unity3d,Old,Blue,0,0\n' +
      '8,1,../unsafe,Blue,Blue,shared/cloth.unity3d,../bad',
  )
  const a = await pack('masks', [{ name: wardrobeSheet, bytes }, ...entries])
  const table = a.lists[0]!
  const row = (i: number) => ({ source: a.source, table, row: table.rows[i]! })
  return { a, first: row(0), invalid: row(1) }
}

it('resolves independent masks by profile and refuses mismatched object selections', async () => {
  const { a, first, invalid } = await maskOwner()
  const records = directory(28)
  records.entries.push({ ...records.entries[0]!, key: 'Blue_low', pathId: 33n })
  let reads = 0
  const inspect = async () => {
    reads++
    return records
  }
  const low = new WardrobeSources([a], [base], inspect, { detail: 'low' })
  expect((await low.resolve(first, 'braMask', signal)).status).toBe('suppressed')
  expect((await low.resolve(invalid, 'bodyMask', signal)).status).toBe('unavailable')
  expect((await low.resolve(invalid, 'braMask', signal)).status).toBe('unavailable')
  await expect(low.resolve(first, 'innerMask', signal)).rejects.toThrow('supplier')
  const fallback = new WardrobeSources([a], [base], inspect, { sex: 0 })
  expect((await fallback.resolve(first, 'bodyMask', signal)).status).toBe('suppressed')
  expect(reads).toBe(0)
  const found = await low.resolve(first, 'bodyMask', signal)
  expect(found).toMatchObject({
    status: 'resolved',
    path,
    assetName: 'Blue_low',
    target: { asset: 'Blue_low' },
    candidates: [{ classId: 28, pathId: 33n }],
  })
  const high = new WardrobeSources([a], [base], inspect, {
    detail: 'low',
    profile: { host: 'Koikatu', plugins: new Map(), issues: [], forceHighPoly: true },
  })
  expect(await high.resolve(first, 'bodyMask', signal, found.candidates[0])).toMatchObject({
    status: 'unavailable',
    reason: 'selection',
  })
  expect(await high.resolve(first, 'bodyMask', signal)).toMatchObject({
    status: 'resolved',
    assetName: 'Blue',
    candidates: [{ classId: 28, pathId }],
  })
  expect(first.row.fields[4]).toBe('Blue')
})

it('pins package mask overrides and reports duplicate local images before opening a bundle', async () => {
  const image = { name: png, bytes: Buffer.of(1) }
  const bundle = { name: path, bytes: Buffer.of(2) }
  const { a, first } = await maskOwner([bundle, image])
  const inspect = async () => {
    throw new Error('Unexpected bundle read')
  }
  const source = new WardrobeSources([a], [base], inspect)
  expect(await source.resolve(first, 'bodyMask', signal)).toMatchObject({
    status: 'resolved',
    path: png,
    candidates: [{ kind: 'image', provider: { source: a.source } }],
  })
  const duplicates = await maskOwner([image, bundle, image])
  const library = new WardrobeSources([duplicates.a], [base], inspect)
  expect(await library.resolve(duplicates.first, 'bodyMask', signal)).toMatchObject({
    status: 'unavailable',
    reason: 'registration',
  })
})

it('resolves model detail before pinning an export and never substitutes the high model', async () => {
  const { a, r } = await owner()
  const low = { key: 'exports/blue_low.prefab', pathId: 7n, classId: 1, fileId: 0 }
  const inspect = async () => ({ ordinal: 2, entries: [...directory().entries, low] })
  const source = new WardrobeSources([a], [base], inspect, { detail: 'low' })
  const result = await source.resolve(r, 'main', signal)
  expect(result).toMatchObject({
    status: 'resolved',
    assetName: 'Blue_low',
    candidates: [{ key: low.key, pathId: 7n }],
  })
  expect(r.row.main.asset).toBe('Blue')
  const high = new WardrobeSources([a], [base], inspect, {
    detail: 'low',
    profile: { host: 'Koikatu', plugins: new Map(), issues: [], forceHighPoly: true },
  })
  expect(await high.resolve(r, 'main', signal, result.candidates[0])).toMatchObject({
    status: 'unavailable',
    reason: 'selection',
  })
  expect(await high.resolve(r, 'main', signal)).toMatchObject({
    assetName: 'Blue',
    candidates: [{ key, pathId }],
  })
  const missing = new WardrobeSources([a], [base], async () => directory(), { detail: 'low' })
  expect(await missing.resolve(r, 'main', signal)).toMatchObject({
    status: 'missing',
    reason: 'object',
    candidates: [],
  })
  expect((await missing.resolve(r, 'thumbnail', signal)).assetName).toBe('Blue')
})

it('skips low detail accessories before opening any provider, even with Force High Poly', async () => {
  const data = Buffer.from(
    '122\n1\n\nID,MainAB,MainData,Kind,HideHair\n2,shared/cloth.unity3d,Blue,1,0',
  )
  const a = await pack('heads', [{ name: wardrobeSheet, bytes: data }])
  const table = a.lists[0]!
  const r = { source: a.source, table, row: table.rows[0]! }
  let inspections = 0
  const inspect = async () => {
    inspections++
    return directory()
  }
  const lib = new WardrobeSources([a], [base], inspect, {
    detail: 'low',
    accessories: { loadHeadAccessory: false, loadAllAccessory: false },
    profile: { host: 'Koikatu', plugins: new Map(), issues: [], forceHighPoly: true },
  })
  expect(await lib.resolve(r, 'main', signal)).toMatchObject({
    status: 'suppressed',
    candidates: [],
    failures: [],
  })
  expect(inspections).toBe(0)
  const standard = new WardrobeSources([a], [base], inspect, { detail: 'low' })
  expect(await standard.resolve(r, 'main', signal)).toMatchObject({
    status: 'resolved',
    assetName: 'Blue',
  })
  expect(inspections).toBe(1)
})

it('resolves incompatible tops and bras to stock zero without changing the saved target', async () => {
  const stock = { ...base, path: 'abdata/chara/etc.unity3d' }
  for (const [category, sex, value] of [
    [105, 0, 3],
    [107, 1, 2],
  ] as const) {
    const sheet = Buffer.from(
      category +
        '\n1\n\nID,Sex,MainAB,MainData,ThumbAB,ThumbTex\n5,' +
        value +
        ',shared/cloth.unity3d,Blue,shared/cloth.unity3d,Blue',
    )
    const a = await pack('registered', [
      { name: wardrobeSheet, bytes: sheet },
      { name: path },
      { name: stock.path },
    ])
    const table = a.lists[0]!
    const r = { source: a.source, table, row: table.rows[0]! }
    const inspect = async () => ({
      ordinal: 2,
      entries: [
        ...directory().entries,
        ...directory(28).entries,
        { key: 'objects/p_dummy_low.prefab', fileId: 0, pathId: 3n, classId: 1 },
      ],
    })
    const lib = new WardrobeSources([a], [stock], inspect, { sex, detail: 'low' })
    const choice = await lib.resolve(r, 'main', signal)
    expect(choice).toMatchObject({
      status: 'resolved',
      path: stock.path,
      assetName: 'p_dummy_low',
      defaultSlot: 0,
      candidates: [{ provider: stock, pathId: 3n }],
    })
    expect(r.row).toMatchObject({ slot: 5, main: { asset: 'Blue', path } })
    expect(await lib.resolve(r, 'thumbnail', signal)).toMatchObject({
      status: 'resolved',
      path,
      assetName: 'Blue',
    })
    expect(
      await new WardrobeSources([a], [], inspect, { sex }).resolve(r, 'main', signal),
    ).toMatchObject({ status: 'missing', reason: 'path', defaultSlot: 0 })
    const compatible = new WardrobeSources([a], [stock], inspect, { sex: sex === 1 ? 0 : 1 })
    expect(await compatible.resolve(r, 'main', signal)).toMatchObject({
      status: 'resolved',
      path,
      assetName: 'Blue',
    })
    expect(await compatible.resolve(r, 'main', signal, choice.candidates[0])).toMatchObject({
      status: 'unavailable',
      reason: 'selection',
    })
  }
})

it('filters by exact library path and type, retaining source identity even for identical export keys and IDs', async () => {
  const { a, r } = await owner()
  const b = await pack('provider', [{ name: path.replaceAll('/', '\\') }])
  const other = await pack('other', [
    { name: 'abdata/else/cloth.unity3d' },
    { name: path.toUpperCase() },
  ])
  const read: string[] = []
  const lib = new WardrobeSources([a, other, b], [base], async (p) => {
    read.push(p.source.token)
    return directory()
  })
  const lookup = await lib.resolve(r, 'main', signal)
  expect(read).toEqual([b.source.token, base.source.token])
  expect(lookup).toMatchObject({
    status: 'ambiguous',
    path,
    candidates: [
      {
        kind: 'bundle',
        ordinal: 2,
        key,
        pathId,
        classId: 1,
        provider: { source: b.source, member: { ordinal: 0, record: b.members[0]!.record } },
      },
      { kind: 'bundle', key, pathId, provider: base },
    ],
  })
  for (const { provider } of lookup.candidates) {
    const selected = await lib.resolve(r, 'main', signal, provider.source)
    expect(selected).toMatchObject({ status: 'resolved', candidates: [{ provider }] })
  }
  expect(await lib.resolve(r, 'thumbnail', signal)).toMatchObject({
    status: 'missing',
    reason: 'object',
  })
  expect(read).toHaveLength(2)
  expect(await lib.resolve(r, 'main', signal, other.source)).toMatchObject({
    status: 'unavailable',
    reason: 'selection',
  })
  await expect(lib.resolve(r, 'main', signal, { ...b.source, version: 'changed' })).rejects.toThrow(
    'version',
  )
  await expect(
    lib.resolve({ ...r, source: { ...r.source, size: 0 } }, 'main', signal),
  ).rejects.toThrow('version')
  await expect(
    lib.resolve({ ...r, table: { ...r.table, path: 'other' } }, 'main', signal),
  ).rejects.toThrow('registration')
  await expect(lib.resolve(r, 'main', AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
})

it('uses image redirects only for texture fields and never hides duplicate files or a broken local registration', async () => {
  const { a, r } = await owner()
  const b = await pack('images', [{ name: png }])
  const lib = new WardrobeSources([a, b], [base], async () => directory())
  expect(await lib.resolve(r, 'main', signal)).toMatchObject({
    status: 'resolved',
    candidates: [{ kind: 'bundle', provider: base }],
  })
  expect(await lib.resolve(r, 'thumbnail', signal)).toMatchObject({
    status: 'resolved',
    path: png,
    candidates: [{ kind: 'image', provider: { source: b.source } }],
  })
  expect(await lib.resolve({ ...r, row: r.table.rows[1]! }, 'main', signal)).toMatchObject({
    status: 'unavailable',
    reason: 'registration',
  })
  const two = new WardrobeSources(
    [a, b, await pack('duplicate', [{ name: png }])],
    [base],
    async () => directory(),
  )
  expect((await two.resolve(r, 'thumbnail', signal)).status).toBe('ambiguous')
  const duplicate = await owner([{ name: path }, { name: path }])
  expect(
    await new WardrobeSources([duplicate.a], [base], async () => directory()).resolve(
      duplicate.r,
      'main',
      signal,
    ),
  ).toMatchObject({ status: 'unavailable', reason: 'registration' })
  const same = await owner([{ name: path }])
  const local = new WardrobeSources([same.a], [base], async (p) => directory(p.member ? 28 : 1))
  expect(await local.resolve(same.r, 'main', signal)).toMatchObject({
    status: 'missing',
    reason: 'object',
  })
  expect(await local.resolve(same.r, 'thumbnail', signal)).toMatchObject({
    status: 'resolved',
    candidates: [{ provider: { source: same.a.source } }],
  })
  expect(
    await new WardrobeSources([a], [], async () => directory()).resolve(r, 'main', signal),
  ).toMatchObject({ status: 'missing', reason: 'path' })
})

it('retains failed providers beside valid candidates and retries failed and cancelled inspections', async () => {
  const { a, r } = await owner()
  const b = await pack('external', [{ name: path }])
  let count = 0
  const cancel = new AbortController()
  const lib = new WardrobeSources([a, b], [base], async (p) => {
    if (!p.member) return directory()
    count++
    if (count === 1) cancel.abort()
    if (count === 2) throw new Error('Bad archive')
    return directory(28)
  })
  await expect(lib.resolve(r, 'main', cancel.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(await lib.resolve(r, 'main', signal)).toMatchObject({
    status: 'unavailable',
    reason: 'unreadable',
    candidates: [{ provider: base }],
    failures: [{ provider: { source: b.source }, message: 'Bad archive' }],
  })
  expect(await lib.resolve(r, 'main', signal)).toMatchObject({
    status: 'resolved',
    candidates: [{ provider: base }],
  })
  expect(count).toBe(3)
  const failed = new WardrobeSources([a, b], [base], async (p) => directory(p.member ? null : 1))
  expect(await failed.resolve(r, 'main', signal)).toMatchObject({
    status: 'unavailable',
    failures: [{ message: expect.stringMatching(/Unresolved/) }],
  })
})

it('revalidates the full archive record and typed export after an explicit choice', async () => {
  const { a, r } = await owner()
  const b = await pack('external', [{ name: path }, { name: path }])
  const lib = new WardrobeSources([a, b], [], async () => {
    const { ordinal, entries } = directory()
    return {
      ordinal,
      entries: [...entries, { ...entries[0]!, key: 'other/blue.obj', pathId: pathId + 1n }],
    }
  })
  const all = await lib.resolve(r, 'main', signal, b.source)
  expect(all.status).toBe('ambiguous')
  expect(all.candidates).toHaveLength(4)
  for (const candidate of all.candidates) {
    if (candidate.kind !== 'bundle') throw Error('Expected a typed binding')
    const chosen = structuredClone(candidate)
    expect(await lib.resolve(r, 'main', signal, chosen)).toMatchObject({
      status: 'resolved',
      candidates: [candidate],
    })
    const { provider } = candidate
    for (const changed of [
      { key: 'missing' },
      { ordinal: 44 },
      { pathId: 0n },
      { classId: 28 as const },
      { provider: { ...provider, path: 'unrelated' } },
      { provider: { ...provider, member: { ...provider.member!, offset: 23 } } },
    ]) {
      expect(await lib.resolve(r, 'main', signal, { ...candidate, ...changed })).toMatchObject({
        status: 'unavailable',
        reason: 'selection',
        candidates: [],
      })
    }
  }
})

it('rejects explicit choices with stale nested records or a conflicting manifest identity', async () => {
  const { a, r } = await owner()
  const packB = await pack('provider', [{ name: path }, { name: png }])
  const b = { ...packB, source: { ...packB.source, digest: 'a'.repeat(64) } }
  const lib = new WardrobeSources([a, b], [], async () => directory())
  for (const usage of ['main', 'thumbnail'] as const) {
    const choice = (await lib.resolve(r, usage, signal)).candidates[0]!
    const { provider } = choice
    const { source } = provider,
      member = provider.member!
    for (const delta of [
      { member: { ...member, path: 'abdata/elsewhere' } },
      { member: { ...member, record: { ...member.record, version: 'old' } } },
      { member: { ...member, record: { ...member.record, token: 'other' } } },
      { member: { ...member, record: { ...member.record, size: member.record.size + 1 } } },
      { source: { ...source, guid: 'other' } },
      { source: { ...source, manifestVersion: 'other' } },
      { source: { ...source, digest: 'b'.repeat(64) } },
    ]) {
      expect(
        await lib.resolve(r, usage, signal, { ...choice, provider: { ...provider, ...delta } }),
      ).toMatchObject({
        status: 'unavailable',
        reason: 'selection',
        candidates: [],
      })
    }
    expect((await lib.resolve(r, usage, signal, structuredClone(choice))).status).toBe('resolved')
    const beforeDigest = new WardrobeSources([a, packB], [], async () => directory())
    const older = (await beforeDigest.resolve(r, usage, signal)).candidates[0]!
    expect((await lib.resolve(r, usage, signal, older)).status).toBe('resolved')
    expect((await beforeDigest.resolve(r, usage, signal, choice)).reason).toBe('selection')
  }
})

it('rejects a stale local member path even when its offset still matches', async () => {
  const { a, r } = await owner([{ name: path }])
  const stale = structuredClone(r)
  Object.assign(stale.row.main.member!, { path: 'abdata/other.bundle' })
  const lib = new WardrobeSources([a], [], async () => directory())
  await expect(lib.resolve(stale, 'main', signal)).rejects.toThrow('member')
  expect((await lib.resolve(r, 'main', signal)).status).toBe('resolved')
})

it('disallows implicit unlabelled sources, unsupported entries, aliases and unselected owners', async () => {
  const { a, r } = await owner()
  const b = await pack('', [{ name: path }])
  const c = await pack('restricted', [{ name: path, flags: 1 }])
  const inspect = async () => directory()
  const lib = new WardrobeSources([a, b, c], [base], inspect)
  expect(await lib.resolve(r, 'main', signal)).toMatchObject({
    status: 'unavailable',
    failures: [
      { message: expect.stringMatching(/Unpinned/) },
      { message: expect.stringMatching(/Encrypted/) },
    ],
  })
  await expect(
    new WardrobeSources([b], [base], inspect).resolve(r, 'main', signal),
  ).rejects.toThrow('owner')
  expect(() => new WardrobeSources([b, b], [], inspect)).toThrow('Duplicate')
  for (const path of ['abdata/../shared', 'file.bundle', 'D:/abdata/file.bundle'])
    expect(() => new WardrobeSources([a], [{ ...base, path }], inspect)).toThrow()
})
