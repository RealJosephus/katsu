import { describe, expect, it } from 'vitest'
import { AssetIndex, type AssetEntry, type AssetPackage, type AssetRef } from '../../src/assets'
import { memorySource, type ByteSource } from '../../src/io/source'

const digestA = 'a'.repeat(64)
const digestB = 'b'.repeat(64)
const part = {
  kind: 'sideloader',
  category: 4,
  slot: 0,
  path: 'body/coat.bundle',
  name: 'Coat',
} as const
const ref = { ...part, guid: 'outerwear' }

function pack(token: string, entries: readonly AssetEntry[]): AssetPackage {
  return { token, version: 'v1', size: 31, entries }
}

function texture(name: string, ...dependencies: AssetRef[]): AssetPackage {
  return pack(name, [{ kind: 'texture', name, path: name + '.png', dependencies }])
}

function use(name: string): AssetRef {
  return { kind: 'texture', name }
}

describe('package and entry identity', () => {
  it('keeps names, registries, categories, original slots and package versions separate', () => {
    const index = new AssetIndex()
    const shader = { kind: 'shader', name: part.name, path: part.path } as const
    const base = { ...part, kind: 'base' } as const
    index.upsert(pack('base', [base]))
    index.upsert({ ...pack('other', [part]), guid: 'other' })
    expect(index.resolve(ref).status).toBe('missing')
    index.upsert({
      ...pack('installed', [part, { ...part, category: 2 }, { ...part, slot: 1 }, shader]),
      guid: ref.guid,
      manifestVersion: '1.2',
      digest: digestA,
    })
    expect(index.resolve({ kind: 'base', category: 4, slot: 0 })).toMatchObject({
      status: 'resolved',
      candidate: { source: { token: 'base' } },
    })
    expect(index.resolve({ kind: 'shader', name: part.name })).toMatchObject({
      status: 'resolved',
      candidate: { entry: shader },
    })
    expect(
      index.resolve({ ...ref, path: 'body\\coat.bundle', manifestVersion: '1.2' }),
    ).toMatchObject({
      status: 'resolved',
      candidate: { source: { token: 'installed', version: 'v1', digest: digestA }, entry: part },
    })
    expect(index.resolve({ ...ref, manifestVersion: '1.1' }).status).toBe('conflict')
    expect(index.resolve({ ...ref, digest: digestB }).status).toBe('conflict')
    expect(index.resolve({ ...ref, version: 'v0' }).status).toBe('conflict')
    expect(index.resolve({ ...ref, path: 'body/COAT.bundle' }).status).toBe('missing')
    expect(index.resolve({ ...ref, name: 'Other' }).status).toBe('missing')
    expect(index.resolve({ ...ref, slot: 2 }).status).toBe('missing')
  })

  it('does not silently pick between duplicate names or duplicate package identities', () => {
    const index = new AssetIndex()
    for (const [token, digest] of [
      ['one', digestA],
      ['two', digestB],
    ] as const) {
      index.upsert({ ...pack(token, [part]), guid: ref.guid, digest })
    }
    expect(index.resolve(ref)).toMatchObject({
      status: 'ambiguous',
      candidates: [{ source: { token: 'one' } }, { source: { token: 'two' } }],
    })
    expect(index.resolve({ ...ref, digest: digestB })).toMatchObject({
      status: 'resolved',
      candidate: { source: { token: 'two' } },
    })
    index.upsert(
      pack('colors', [
        { kind: 'texture', path: 'a/red.png', name: 'Red' },
        { kind: 'texture', path: 'b/red.png', name: 'Red' },
      ]),
    )
    expect(index.resolve(use('Red')).status).toBe('ambiguous')
    expect(index.resolve({ ...use('Red'), path: 'b/red.png' }).status).toBe('resolved')
  })

  it('requires both the token and digest for an unlabelled mod, including its shaders', () => {
    const index = new AssetIndex()
    const shader = { kind: 'shader', name: 'Shade', path: 'manifest.xml' } as const
    const source = { ...pack('unknown', [part, shader]), guid: '' }
    const pin = { token: source.token, digest: digestA }
    index.upsert(source)
    expect(index.resolve({ ...part, ...pin }).status).toBe('conflict')
    index.upsert({ ...source, digest: digestA })
    for (const entry of [part, shader]) {
      expect(index.resolve(entry).status).toBe('conflict')
      expect(index.resolve({ ...entry, guid: '' }).status).toBe('conflict')
      expect(index.resolve({ ...entry, token: source.token }).status).toBe('conflict')
      expect(index.resolve({ ...entry, digest: digestA }).status).toBe('conflict')
      expect(index.resolve({ ...entry, ...pin }).status).toBe('resolved')
    }
    expect(() => index.upsert({ ...source, digest: digestB })).toThrow(/new source version/)
    expect(index.get(source.token)?.digest).toBe(digestA)
    expect(() => new AssetIndex([{ from: { ...part, guid: '' }, to: ref }])).toThrow(
      /token and digest/,
    )
  })

  it('retains the original locator and records each explicit migration after a direct lookup', () => {
    const old = { ...ref, guid: 'retired' }
    const mid = { ...ref, guid: 'intermediate' }
    const steps = [
      { from: old, to: mid },
      { from: mid, to: ref },
    ]
    const index = new AssetIndex(steps)
    index.upsert(texture('uses-old', old))
    expect(index.resolve(old)).toMatchObject({
      status: 'missing',
      reference: old,
      migrations: steps,
    })
    expect(index.upsert({ ...pack('active', [part]), guid: ref.guid }).affected).toEqual([
      'active',
      'uses-old',
    ])
    expect(index.resolve(old)).toMatchObject({
      status: 'resolved',
      reference: old,
      migrations: steps,
      candidate: { source: { token: 'active' } },
    })
    expect(index.resolve({ ...old, slot: 1 }).status).toBe('missing')
    index.upsert({ ...pack('original', [part]), guid: old.guid })
    expect(index.resolve(old)).toMatchObject({
      status: 'resolved',
      migrations: [],
      candidate: { source: { token: 'original' } },
    })
    expect(index.dependents('active')).toEqual([])
    expect(index.remove('original').affected).toEqual(['original', 'uses-old'])
    expect(index.dependents('active')).toEqual(['uses-old'])
  })

  it('does not resolve cycles or conflicting migrations by registration order', () => {
    const a = use('a')
    const b = use('b')
    const step = { from: a, to: b }
    const cycle = new AssetIndex([step, { from: b, to: a }])
    cycle.upsert(texture('start', a))
    expect(cycle.resolve(a)).toMatchObject({
      status: 'conflict',
      message: expect.stringMatching(/cycle/),
    })
    expect(() => new AssetIndex([step, step])).toThrow(/Conflicting migration/)
    expect(() => new AssetIndex([{ from: a, to: ref }])).toThrow(/Conflicting migration/)
  })

  it('rejects invalid addresses and truncated ranges without publishing the replacement', () => {
    const index = new AssetIndex()
    index.upsert(texture('valid'))
    const entry = { kind: 'model', name: 'Model', path: 'model.bin' } as const
    expect(() =>
      index.upsert(pack('valid', [{ ...entry, range: { offset: 30, length: 2 } }])),
    ).toThrow(/Truncated/)
    expect(() => index.upsert(pack('valid', [part]))).toThrow(/GUID/)
    expect(() => index.upsert({ ...pack('valid', [entry]), directoryOffset: 32 })).toThrow(
      /Truncated/,
    )
    for (const path of ['../model', 'a//b', 'C:\\private', '/root', 'a\0b']) {
      expect(() => index.resolve({ ...entry, path })).toThrow(/relative asset path/)
    }
    expect(() => index.resolve({ ...entry, digest: 'short' })).toThrow(/SHA-256/)
    expect(() => index.resolve({ ...ref, category: -1 })).toThrow(/non-negative/)
    expect(() => index.resolve({ ...ref, slot: 0.1 })).toThrow(/non-negative/)
    expect(() => index.resolve({ kind: 'base', name: 'fallback' })).toThrow(/category/)
    expect(index.revision).toBe(1)
    expect(index.resolve(use('valid')).status).toBe('resolved')
  })

  it('rejects invalid serialized selector types before replacing a live registration', () => {
    const index = new AssetIndex()
    const source = { ...pack('valid', [part]), guid: ref.guid }
    index.upsert(source)
    for (const invalid of [
      { guid: 42 },
      { manifestVersion: 7 },
      { gameLabels: [null] },
      { entries: [{ ...part, kind: 'unknown' }] },
    ]) {
      const imported: AssetPackage = JSON.parse(JSON.stringify({ ...source, ...invalid }))
      expect(() => index.upsert(imported)).toThrow()
      expect(index.revision).toBe(1)
      expect(index.get(source.token)).toEqual(source)
      expect(index.resolve(ref).status).toBe('resolved')
    }
  })
})

describe('dependency changes', () => {
  it('reports one issue per reference and revision with all affected owners, even in a cycle', () => {
    const index = new AssetIndex()
    index.upsert(texture('a', use('b'), use('c')))
    index.upsert(texture('b', use('a'), use('c')))
    index.upsert(texture('unrelated'))
    const roots = [
      { owner: 'first', reference: use('a') },
      { owner: 'second', reference: use('b') },
    ]
    const first = index.inspect(roots)
    expect(first.assets).toHaveLength(2)
    expect(first.diagnostics).toMatchObject([
      { status: 'missing', reference: use('c'), owners: ['first', 'second'], revision: 3 },
    ])
    const added = index.upsert(texture('c'))
    expect(added).toEqual({ revision: 4, changed: ['c'], affected: ['c', 'a', 'b'] })
    expect(index.inspect(roots).diagnostics).toEqual([])
    expect(index.remove('c').affected).toEqual(['c', 'a', 'b'])
    expect(index.remove('c')).toEqual({ revision: 5, changed: [], affected: [] })
    expect(index.inspect(roots).diagnostics[0]?.revision).toBe(5)
    expect(first.diagnostics[0]?.revision).toBe(3)
  })

  it('rechecks ambiguous and pinned branches independently and clears obsolete edges', () => {
    const index = new AssetIndex()
    index.upsert({ ...texture('file'), digest: digestA })
    index.upsert(texture('ambiguous', use('file')))
    index.upsert(texture('pinned', { ...use('file'), digest: digestA }))
    const duplicate = { ...texture('file'), token: 'duplicate', digest: digestB }
    expect(index.upsert(duplicate).affected).toEqual(['duplicate', 'ambiguous'])
    expect(index.remove('duplicate').affected).toEqual(['duplicate', 'ambiguous'])
    index.upsert({ ...texture('ambiguous'), version: 'v2' })
    expect(index.dependents('file')).toEqual(['pinned'])
    expect(index.upsert({ ...texture('file'), version: 'v2', digest: digestB }).affected).toEqual([
      'file',
      'pinned',
    ])
    expect(
      index.inspect([{ owner: 'target', reference: use('pinned') }]).diagnostics[0]?.status,
    ).toBe('conflict')
  })

  it('keeps a metadata snapshot independent of the provider objects', () => {
    const index = new AssetIndex()
    const dependency = { kind: 'texture' as const, name: 'first' }
    const entry = { kind: 'model' as const, path: 'v', name: 'v', dependencies: [dependency] }
    const data = {
      ...pack('v', [entry]),
      read: () => {
        throw new Error('retained handle')
      },
    }
    index.upsert(data)
    entry.name = 'later'
    dependency.name = 'second'
    expect(index.get('v')).not.toHaveProperty('read')
    expect(index.get('v')?.entries[0]).toMatchObject({ name: 'v', dependencies: [use('first')] })
    expect(Object.isFrozen(index.get('v')?.entries[0]?.dependencies?.[0])).toBe(true)
  })
})

describe('incremental source scans', () => {
  const file = (token: string, version = 'v1') => memorySource(new Uint8Array([9]), token, version)
  async function describeFile(source: ByteSource, signal?: AbortSignal) {
    const bytes = await source.read(0, 1, signal)
    return {
      ...texture(source.token),
      size: source.size,
      version: source.version,
      modified: bytes[0]!,
    }
  }

  it('reads each changed source once and preserves absent files in a partial scan', async () => {
    const index = new AssetIndex()
    const seen: string[] = []
    const scan = (files: ByteSource[]) =>
      index.scan(files, async (source) => {
        seen.push(source.token)
        return describeFile(source)
      })
    expect(await scan([file('a'), file('b')])).toEqual({
      revision: 1,
      changed: ['a', 'b'],
      affected: ['a', 'b'],
    })
    const a = index.get('a')
    expect(a?.modified).toBe(9)
    expect(await scan([file('a')])).toEqual({ revision: 1, changed: [], affected: [] })
    expect(index.get('b')).toBeDefined()
    expect((await scan([file('a'), file('b', 'v2')])).changed).toEqual(['b'])
    expect(index.get('a')).toBe(a)
    expect(index.get('b')?.version).toBe('v2')
    expect(seen).toEqual(['a', 'b', 'b'])
    await expect(scan([memorySource(new Uint8Array(2), 'a', 'v1')])).rejects.toThrow(
      /version changed/,
    )
  })

  it('does not publish partial metadata on duplicate, invalid, cancelled or stale scans', async () => {
    const index = new AssetIndex()
    await expect(index.scan([file('a'), file('a')], describeFile)).rejects.toThrow(/Duplicate/)
    await expect(
      index.scan([file('a'), file('b')], async (source) => ({
        ...(await describeFile(source)),
        version: source.token === 'b' ? 'v2' : 'v1',
      })),
    ).rejects.toThrow(/version changed/)
    const controller = new AbortController()
    await expect(
      index.scan(
        [file('a'), file('b')],
        async (source, signal) => {
          const pack = await describeFile(source, signal)
          if (source.token === 'b') controller.abort(new Error('cancelled'))
          return pack
        },
        controller.signal,
      ),
    ).rejects.toThrow(/cancelled/)
    expect(index.revision).toBe(0)
    await expect(
      index.scan([file('a')], async (source) => {
        const pack = await describeFile(source)
        index.upsert(texture('fresh'))
        return pack
      }),
    ).rejects.toThrow(/library changed/)
    expect(index.get('a')).toBeUndefined()
    expect(index.get('b')).toBeUndefined()
    expect(index.get('fresh')).toBeDefined()
    expect(index.revision).toBe(1)
  })

  it('snapshots descriptors before an asynchronous directory iterator resumes', async () => {
    const index = new AssetIndex()
    const labels = ['first', 'second']
    async function* list() {
      yield file('a')
      labels.length = 0
      yield file('b')
    }
    await index.scan(list(), async (source) => ({
      ...(await describeFile(source)),
      gameLabels: labels,
      directoryOffset: 0,
    }))
    expect(index.get('a')).toMatchObject({ gameLabels: ['first', 'second'], directoryOffset: 0 })
    expect(index.get('b')?.gameLabels).toEqual([])
    await expect(index.scan([file('a'), file('a', 'v2')], describeFile)).rejects.toThrow(
      /Duplicate/,
    )
    expect(index.get('a')?.version).toBe('v1')
  })
})
