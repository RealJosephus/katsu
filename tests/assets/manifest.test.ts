import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { AssetIndex } from '../../src/assets'
import { readManifest } from '../../src/assets/manifest'
import { readZipDirectory } from '../../src/assets/zip'
import { byteSource, memorySource } from '../../src/io/source'
import { archive } from './archive'

function document(fields: string) {
  return Buffer.from('<manifest schema-ver="1">' + fields + '</manifest>')
}

async function manifest(bytes: Buffer, token = 'mod') {
  const file = memorySource(archive([{ name: 'manifest.xml', bytes }]).bytes, token, 'file-1')
  const result = await readManifest(file, await readZipDirectory(file))
  if (!result) throw new Error('Missing fixture manifest')
  return result
}

it('reads the root manifest through ZIP validation and leaves referenced bundles unopened', async () => {
  const xml = document(
    '<guid> mod.test </guid><name>Test &amp; <![CDATA[Co.]]></name>' +
      '<author>A</author><version> 2.0 </version><game> First </game><game/><game>Second</game>' +
      '<plugin><guid>ignored</guid><game>ignored</game></plugin>' +
      '<MaterialEditor><Shader Name="Surface" AssetBundle="fx/base.unity3d"/></MaterialEditor>' +
      '<KK_MaterialEditor><Shader Name="Shine" AssetBundle="fx/base.unity3d" Asset="shine"/></KK_MaterialEditor>',
  )
  const { bytes } = archive(
    [
      { name: 'abdata/fx/base.unity3d', bytes: Buffer.alloc(512000) },
      { name: 'Manifest.XML', method: 8, descriptor: 'signed', bytes: xml },
      { name: 'nested/manifest.xml', bytes: document('<guid>other</guid>') },
    ],
    { zip64: true },
  )
  const file = memorySource(bytes, 'library', 'file-2')
  const source = byteSource(file, async (range) => {
    expect(range.offset).toBeGreaterThan(512000)
    return { origin: range, bytes: await file.read(range.offset, range.length) }
  })
  const directory = await readZipDirectory(source)
  const result = await readManifest(source, directory)
  expect(result?.package).toMatchObject({ title: 'Test & Co.', author: 'A' })
  expect(result).toMatchObject({
    ordinal: 1,
    schemaVersion: 1,
    guid: 'mod.test',
    name: 'Test & Co.',
    author: 'A',
    version: '2.0',
    gameLabels: [' First ', '', 'Second'],
    games: ['First', 'Second'],
    dependencies: [],
    shaders: [
      {
        registry: 'MaterialEditor',
        name: 'Surface',
        assetBundle: 'fx/base.unity3d',
        asset: '',
        ordinals: [2],
      },
      { registry: 'KK_MaterialEditor', name: 'Shine', asset: 'shine', ordinals: [2] },
    ],
    package: {
      token: 'library',
      version: 'file-2',
      manifestVersion: '2.0',
      directoryOffset: directory.directory.offset,
      entries: [
        { kind: 'manifest', path: 'Manifest.XML', name: 'manifest.xml' },
        { kind: 'shader', path: 'abdata/fx/base.unity3d', name: 'Surface' },
        { kind: 'shader', path: 'abdata/fx/base.unity3d', name: 'Shine' },
      ],
    },
  })
  const index = new AssetIndex()
  index.upsert(result!.package)
  expect(index.resolve({ kind: 'shader', guid: 'mod.test', name: 'Shine' }).status).toBe('resolved')
})

it('keeps declared dependencies separate from symbolic category and strip migrations', async () => {
  const source = await manifest(
    document(
      '<dependencies><dependency guid="base" version="3"/></dependencies>' +
        '<migrationInfo><info category="head" guidOld="legacy" idOld="2" idNew="4"/>' +
        '<info migrationType="StripAll" guidOld="removed"/></migrationInfo>' +
        '<guid>dependent</guid><other><dependency>ignored</dependency></other>',
    ),
  )
  expect(source.migrations).toMatchObject([
    {
      migrationType: 'Migrate',
      category: 'head',
      guidOld: 'legacy',
      guidNew: 'dependent',
      idOld: '2',
      idNew: '4',
    },
    { migrationType: 'StripAll', guidOld: 'removed' },
  ])
  expect(source.dependencies).toEqual(['base'])
  const index = new AssetIndex()
  index.upsert(source.package)
  const roots = [
    { owner: 'actor', reference: { kind: 'manifest', guid: 'dependent', name: 'manifest.xml' } },
  ] as const
  expect(index.inspect(roots).diagnostics).toMatchObject([
    {
      status: 'missing',
      reference: { kind: 'manifest', guid: 'base', manifestVersion: '3' },
      owners: ['actor'],
    },
  ])
  const base = await manifest(document('<guid>base</guid><version>3</version>'), 'installed')
  expect(index.upsert(base.package).affected).toEqual(['installed', 'mod'])
  expect(index.inspect(roots).diagnostics).toEqual([])
  expect(index.remove('installed').affected).toEqual(['installed', 'mod'])
})

it('keeps an empty GUID isolated until the original package digest and token are supplied', async () => {
  const { bytes } = archive([{ name: 'manifest.xml', bytes: document('<guid/>') }])
  const file = memorySource(bytes, 'anonymous', 'v1')
  const result = await readManifest(file, await readZipDirectory(file))
  expect(result).toMatchObject({ guid: '', gameLabels: [], games: [], version: '' })
  const digest = createHash('sha256').update(bytes).digest('hex')
  const index = new AssetIndex()
  index.upsert({ ...result!.package, digest })
  const ref = { kind: 'manifest', name: 'manifest.xml', guid: '' } as const
  expect(index.resolve(ref).status).toBe('conflict')
  expect(index.resolve({ ...ref, token: file.token, digest }).status).toBe('resolved')
})

it('reports missing and duplicate shader bundles instead of registering a guessed entry', async () => {
  const { bytes } = archive([
    {
      name: 'manifest.xml',
      bytes: document(
        '<guid>mod</guid><MaterialEditor><Shader Name="Missing" AssetBundle="absent"/>' +
          '<Shader Name="Duplicate" AssetBundle="shared"/></MaterialEditor>',
      ),
    },
    { name: 'abdata/shared' },
    { name: 'abdata/shared' },
  ])
  const file = memorySource(bytes)
  const result = await readManifest(file, await readZipDirectory(file))
  expect(result?.shaders).toMatchObject([
    { name: 'Missing', ordinals: [], issue: 'Missing shader bundle' },
    { name: 'Duplicate', ordinals: [0, 1], issue: 'Ambiguous shader bundle' },
  ])
  expect(result?.package.entries).toHaveLength(1)
})

it('distinguishes plain archives, duplicate manifests and stale sources', async () => {
  const xml = document('<guid>one</guid>')
  const plain = memorySource(archive([{ name: 'folder/manifest.xml', bytes: xml }]).bytes)
  expect(await readManifest(plain, await readZipDirectory(plain))).toBeUndefined()
  const { bytes } = archive([
    { name: 'manifest.xml', bytes: xml },
    { name: 'MANIFEST.XML', bytes: xml },
  ])
  const file = memorySource(bytes, 'source', '1')
  const directory = await readZipDirectory(file)
  await expect(readManifest(file, directory)).rejects.toThrow(/Ambiguous root/)
  await expect(readManifest(memorySource(bytes, 'source', '2'), directory)).rejects.toThrow(
    /version changed/,
  )
  await expect(readManifest(file, directory, AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
})

it('refuses invalid XML, unsupported schema, duplicate identities and document types', async () => {
  await expect(manifest(Buffer.from('<manifest schema-ver="2"/>'))).rejects.toThrow(/schema/)
  await expect(manifest(document('<guid>a</guid><guid>b</guid>'))).rejects.toThrow(/Duplicate/)
  await expect(manifest(document('<plugin><guid>nested</guid></plugin>'))).rejects.toThrow(/GUID/)
  await expect(manifest(document('<guid>open'))).rejects.toThrow()
  await expect(
    manifest(Buffer.from('<!DOCTYPE manifest><manifest schema-ver="1"/>')),
  ).rejects.toThrow(/Document types/)
  await expect(
    manifest(Buffer.from('<?xml version="1.0" encoding="UTF-16"?><manifest/>')),
  ).rejects.toThrow(/UTF-8/)
  await expect(
    manifest(document('<guid>a</guid><dependency guid="b">c</dependency>')),
  ).rejects.toThrow(/ambiguous/)
})

it('checks the byte budget and CRC before publishing any manifest fields', async () => {
  const { bytes, central } = archive([
    { name: 'manifest.xml', bytes: document('<guid>one</guid>'), method: 8 },
  ])
  bytes.writeUInt32LE(0, 14)
  bytes.writeUInt32LE(0, central + 16)
  const corrupt = memorySource(bytes)
  await expect(readManifest(corrupt, await readZipDirectory(corrupt))).rejects.toThrow(/CRC-32/)
  bytes.writeUInt32LE(8 * 1024 * 1024 + 1, central + 24)
  const oversized = memorySource(bytes)
  await expect(readManifest(oversized, await readZipDirectory(oversized))).rejects.toThrow(/budget/)
})
