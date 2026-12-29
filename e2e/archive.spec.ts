import { test, expect } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { crc32 } from 'node:zlib'
import { openRuntime } from './browser'
import { archive } from '../tests/assets/archive'
import { sampleMotion } from '../tests/fixtures/vmd'

test('locates declared shader bundles and reports missing dependencies', async ({ page }) => {
  const manifest =
    '<manifest schema-ver="1"><guid>samples.lighting</guid><name>Lantern</name>' +
    '<author>Studio</author><version>1.3</version><game>KK</game><game>KKS</game>' +
    '<MaterialEditor><Shader Name="Warm" AssetBundle="lights.unity3d" Asset="lamp"/>' +
    '<Shader Name="Cool" AssetBundle="absent.unity3d" Asset="other"/></MaterialEditor>' +
    '<migrationInfo><info guidOld="samples.old" idOld="1" idNew="2" category="light"/></migrationInfo></manifest>'
  const { bytes } = archive([
    { name: 'manifest.xml', bytes: Buffer.from(manifest) },
    { name: 'abdata/lights.unity3d', bytes: Buffer.alloc(1) },
  ])
  await openRuntime(page)
  const result = await page.evaluate(
    async (data) => {
      const { run, snapshot } = window.runtime
      const signal = new AbortController().signal
      const file = new File([Uint8Array.from(data)], 'Light.zipmod', { type: 'application/zip' })
      const { asset } = await run({ kind: 'open', source: snapshot(file), name: file.name }, signal)
      const { ordinal, name, guid, author, version, games, migrations, shaders } = asset.manifest!
      return {
        name,
        guid,
        author,
        version,
        games,
        migrations,
        shaders,
        manifest: asset.members![ordinal]!.name,
        bundles: shaders.flatMap((s) => s.ordinals.map((i) => asset.members![i]!.name)),
      }
    },
    [...bytes],
  )
  expect(result).toMatchObject({
    name: 'Lantern',
    guid: 'samples.lighting',
    version: '1.3',
    author: 'Studio',
    games: ['KK', 'KKS'],
    manifest: 'manifest.xml',
    bundles: ['abdata/lights.unity3d'],
    migrations: [
      {
        guidOld: 'samples.old',
        idOld: '1',
        guidNew: 'samples.lighting',
        idNew: '2',
        category: 'light',
      },
    ],
    shaders: [
      { name: 'Warm', asset: 'lamp', ordinals: [0] },
      { name: 'Cool', asset: 'other', ordinals: [], issue: 'Missing shader bundle' },
    ],
  })
  expect(result.shaders[0]?.issue).toBeUndefined()
})

test('opens duplicate entries by ordinal, verifies CRC and saves an independent motion', async ({
  page,
}) => {
  const first = Buffer.from(sampleMotion())
  const second = Buffer.from(first)
  second.writeUInt32LE(47, 118)
  const { bytes: buffer } = archive(
    [
      { name: '../shot.vmd', bytes: first },
      { name: 'clip/shot.vmd', bytes: first },
      { name: 'clip/shot.vmd', bytes: second, descriptor: 'signed' },
      { name: 'clip/other.xml', bytes: Buffer.from('<other />') },
    ],
    { zip64: true },
  )
  await openRuntime(page)
  const saved = await page.evaluateHandle(
    async (data) => {
      const { run, snapshot, Workspace, changes, currentValue, copyName } = window.runtime
      const signal = new AbortController().signal
      const file = new File([Uint8Array.from(data)], 'Shots.zipmod', { type: 'application/zip' })
      const { asset } = await run({ kind: 'open', source: snapshot(file), name: file.name }, signal)
      const { source, inspection, version } = asset
      const members = asset.members!
      const matches = members.flatMap((m, i) => (m.name.includes('clip/shot') ? [i] : []))
      const entry = (ordinal: number) => ({
        source,
        inspection,
        ordinal,
        offset: members[ordinal]!.localOffset,
      })
      const blocked = await run({ kind: 'member', ...entry(3) }, signal).then(
        () => null,
        (e: Error) => e.message,
      )
      const stale = await run(
        { kind: 'member', ...entry(1), offset: members[2]!.localOffset },
        signal,
      ).then(
        () => null,
        (e: Error) => e.message,
      )
      const original = await run({ kind: 'member', ...entry(2) }, signal)
      const checked = await run({ kind: 'checkMember', ...entry(1) }, signal)
      const selected = await run({ kind: 'member', ...entry(1) }, signal)
      const workspace = new Workspace()
      workspace.add([asset, selected.asset])
      workspace.select(workspace.items[1]!.id)
      const field = workspace.selected!.asset.fields.find((f) => f.offset === 118)!
      const before = currentValue(workspace.selected!, field)
      workspace.begin(field.id)
      workspace.move(35)
      workspace.finish()
      async function save() {
        const item = workspace.selected!
        const { copy } = await run(
          { kind: 'copy', source: item.asset.source, edits: changes(item) },
          signal,
        )
        return { copy, name: copyName(item.name, item.asset.format) }
      }
      const motion = await save()
      const reopened = await run(
        { kind: 'open', source: snapshot(motion.copy), name: motion.name },
        signal,
      )
      workspace.select(workspace.items[0]!.id)
      const backup = await save()
      return {
        motion,
        backup,
        details: {
          version,
          matches,
          blocked,
          stale,
          checked,
          first: original.asset.fields[0]!.value,
          before,
          after: reopened.asset.fields.find((f) => f.offset === 118)!.value,
          names: members.map((m) => m.name),
          issue: members[3]!.issue,
          archiveEdits: changes(workspace.selected!),
        },
      }
    },
    [...buffer],
  )
  const result = await saved.evaluate((data) => data.details)
  // Central directory order differs from physical member order.
  expect(result).toMatchObject({
    version: 'ZIP64',
    matches: [1, 2],
    issue: 'Unsafe ZIP member path',
    names: ['clip/other.xml', 'clip/shot.vmd', 'clip/shot.vmd', '../shot.vmd'],
    checked: { size: 233, checksum: crc32(second) },
    first: 30,
    before: 47,
    after: 35,
    archiveEdits: [],
  })
  expect(result.blocked).toContain('Unsafe ZIP member path')
  expect(result.stale).toContain('ZIP member changed')
  second.writeUInt32LE(35, 118)
  for (const [key, name, expected] of [
    ['motion', 'shot.copy.vmd', second],
    ['backup', 'Shots.copy.zipmod', buffer],
  ] as const) {
    const event = page.waitForEvent('download')
    await saved.evaluate(
      (data, key) => window.runtime.download(data[key].copy, data[key].name),
      key,
    )
    const file = await event
    expect(file.suggestedFilename()).toBe(name)
    expect(await readFile(await file.path())).toEqual(expected)
  }
  await saved.dispose()
})

test('fails verification and member reads when a stored motion has an invalid CRC', async ({
  page,
}) => {
  const { bytes } = archive([{ name: 'clip/shot.vmd', bytes: Buffer.from(sampleMotion()) }])
  bytes.writeUInt32LE(47, 30 + 'clip/shot.vmd'.length + 118)
  await openRuntime(page)
  const errors = await page.evaluate(
    async (data) => {
      const { snapshot, run } = window.runtime
      const signal = new AbortController().signal
      const file = new File([Uint8Array.from(data)], 'Shots.zipmod', { type: 'application/zip' })
      const { asset } = await run({ kind: 'open', source: snapshot(file), name: file.name }, signal)
      const entry = { source: asset.source, ordinal: 0, offset: asset.members![0]!.localOffset }
      const checked = await run({ kind: 'checkMember', ...entry }, signal).then(
        () => null,
        (error: Error) => error.message,
      )
      const opened = await run(
        { kind: 'member', ...entry, inspection: asset.inspection },
        signal,
      ).then(
        () => null,
        (error: Error) => error.message,
      )
      return [checked, opened]
    },
    [...bytes],
  )
  expect(errors).toEqual(Array(2).fill('ZIP CRC-32 mismatch: clip/shot.vmd'))
})
