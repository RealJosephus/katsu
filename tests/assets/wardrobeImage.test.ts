import { expect, it } from 'vitest'
import { readWardrobePackage } from '../../src/assets/wardrobePackage'
import { readWardrobeImage } from '../../src/assets/wardrobeImage'
import { memorySource } from '../../src/io/source'
import { samplePreview } from '../fixtures/kk'
import { patternSheet, wardrobeArchive, wardrobeSheet } from '../fixtures/wardrobePackage'

const row = '14,Linen,cloth/roll.UNITY3D,clamp_repeat,cloth/icons,woven'
const main = 'abdata/cloth/roll/clamp_repeat.png'
const thumb = 'abdata/cloth/icons/woven.png'
const png = Buffer.from(samplePreview())

it('prefers exact texture overrides while preserving original bytes and prefab targets', async () => {
  const bytes = Buffer.concat([png, Buffer.from('metadata')])
  const bundle = 'abdata/cloth/roll.UNITY3D'
  const input = memorySource(
    wardrobeArchive(row, 'cloth', [
      { name: bundle },
      { name: main, bytes, method: 8 },
      { name: thumb, bytes: png },
      {
        name: wardrobeSheet,
        bytes: Buffer.from('105\n1\npath\nID,MainAB,MainData\n14,cloth/roll.UNITY3D,clamp_repeat'),
      },
      {
        name: wardrobeSheet,
        bytes: patternSheet(row.replace('clamp_repeat', 'Clamp_repeat'), 431),
      },
    ]),
  )
  const { lists } = await readWardrobePackage(input)
  const targets = lists.map((l) => l.rows[0]!)
  expect(targets.map((t) => t.main.member?.path)).toEqual([bundle, bundle, main])
  expect(targets[2]!.thumbnail.member?.path).toBe(thumb)
  const member = targets[2]!.main.member!
  const img = await readWardrobeImage(input, member)
  expect(img).toMatchObject({ width: 1, height: 1, mipCount: 1, repeat: false })
  expect(img.blob.type).toBe('image/png')
  expect(Buffer.from(await img.blob.arrayBuffer())).toEqual(bytes)
  expect((await readWardrobeImage(input, targets[2]!.thumbnail.member!)).repeat).toBe(true)
  for (const change of [
    { path: thumb },
    { offset: 0 },
    { ordinal: 30 },
    { record: { ...member.record, length: 9 } },
  ]) {
    await expect(readWardrobeImage(input, { ...member, ...change })).rejects.toThrow('Mismatched')
  }
  await expect(readWardrobeImage(memorySource(png), member)).rejects.toThrow('Source version')
  await expect(
    readWardrobeImage(input, member, AbortSignal.abort(new Error('Stopped'))),
  ).rejects.toThrow('Stopped')
})

it('preserves duplicate overrides and rejects undecodable headers instead of selecting a bundle', async () => {
  const file = memorySource(wardrobeArchive(row, 'cloth', [{ name: main }, { name: main }]))
  const { lists } = await readWardrobePackage(file)
  expect(lists[0]!.rows[0]!.main).toMatchObject({
    issue: 'Ambiguous wardrobe image',
    ordinals: [0, 1],
  })
  for (const [bytes, issue] of [
    [Buffer.from('unrecognized'), 'Unsupported'],
    [png.subarray(0, 39), 'PNG'],
    [Buffer.of(0xff, 0xd8, 0xff, 0xc0, 0xff, 0xff), 'JPEG'],
  ] as const) {
    const source = memorySource(wardrobeArchive(row, 'cloth', [{ name: main, bytes }]))
    const { lists } = await readWardrobePackage(source)
    await expect(readWardrobeImage(source, lists[0]!.rows[0]!.main.member!)).rejects.toThrow(issue)
  }
})
