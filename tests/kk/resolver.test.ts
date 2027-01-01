import { decode, encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectFile, prepareCopy } from '../../src/document/files'
import { bindGarmentColors } from '../../src/document/makerGarmentColors'
import { garmentPatternEdits } from '../../src/formats/kk/garmentEdits'
import { readMakerReferences, readWardrobe } from '../../src/formats/kk/wardrobe'
import { snapshot } from '../../src/io/patch'
import { blobSource, memorySource } from '../../src/io/source'
import { sampleOutfit } from '../fixtures/outfit'
import { wardrobeCard } from '../fixtures/wardrobe'
import { resolverId, reference, resolverBytes } from '../fixtures/resolver'

const owned = 'coordinate.5.clothes.0.colorInfo.0.pattern'
const free = 'coordinate.5.clothes.0.colorInfo.1.pattern'
const original = reference({ Website: null, Author: 'Weaver', Name: 'Cloth' })

function tail(payload: Uint8Array) {
  const size = Buffer.alloc(4)
  size.writeUInt32LE(payload.length)
  return Buffer.concat([Uint8Array.of(4, 75, 75, 69, 120, 2, 0, 0, 0), size, payload])
}

it('reads original and local IDs without assigning legacy categories or collapsing duplicates', async () => {
  const legacy = reference({ ModID: '', CategoryNo: undefined })
  const extension = resolverBytes([legacy, original])
  const input = memorySource(wardrobeCard({ extension }))
  const [r] = await readMakerReferences(input, 'card')
  expect(r).toMatchObject({ owner: 'block', version: 3 })
  const entries = r!.references
  expect(entries).toHaveLength(2)
  expect(entries[0]).toMatchObject({ guid: '', slot: 37, localSlot: 100000432 })
  expect(entries[0]).not.toHaveProperty('category')
  expect(entries[0]).not.toHaveProperty('website')
  expect(entries[1]).toMatchObject({
    guid: 'sample.fabric',
    category: 430,
    author: 'Weaver',
    name: 'Cloth',
    website: null,
  })
  for (const [index, bytes] of [legacy, original].entries()) {
    const range = entries[index]!.range
    expect(range.token).toBe(input.token)
    expect(await input.read(range.offset, range.length)).toEqual(bytes)
  }
})

it('keeps indexed records, standalone outfits and older appended plugin maps separate', async () => {
  const extension = resolverBytes([original])
  const input = Buffer.concat([
    wardrobeCard({ extension: resolverBytes([]) }),
    tail(extension),
    Uint8Array.of(41),
  ])
  const list = await readMakerReferences(memorySource(input), 'card')
  expect(list.map((r) => [r.owner, r.version, r.references.length])).toEqual([
    ['block', 3, 0],
    ['tail', 2, 1],
  ])
  const [outfit] = await readMakerReferences(
    memorySource(sampleOutfit(undefined, extension)),
    'outfit',
  )
  expect(outfit).toMatchObject({ owner: 'outfit', version: 3 })
  expect(outfit!.references[0]!.slot).toBe(37)
  const card = await inspectFile(snapshot(new Blob([input])), 'example.png')
  expect(card.fields.some((f) => f.id === owned)).toBe(false)
  expect(await readMakerReferences(memorySource(wardrobeCard()), 'card')).toEqual([])
})

it('isolates a mod pattern with a built-in number across editing, live binding and resized saves', async () => {
  const extension = resolverBytes([original])
  const source = snapshot(new Blob([wardrobeCard({ extension })]))
  const asset = await inspectFile(source, 'example.png')
  expect(asset.sections).toContain('Mod-owned pattern slots preserved: 1')
  expect(asset.fields.filter((f) => f.encoding === 'garmentPattern')).toHaveLength(251)
  expect(asset.fields.some((f) => f.id === owned)).toBe(false)
  expect(() => bindGarmentColors(asset, [{ part: 0 }], new Set([37, 200]))).toThrow(
    /Missing Maker garment pattern/,
  )
  await expect(prepareCopy(source, [{ field: owned, value: 2 }])).rejects.toThrow(/Unknown/)
  await expect(garmentPatternEdits(blobSource(source.blob), new Map([[owned, 2]]))).rejects.toThrow(
    /Unknown/,
  )
  const { copy } = await prepareCopy(source, [{ field: free, value: 202 }])
  expect(copy.size).toBe(source.size + 1)
  const input = blobSource(copy)
  const [entry] = await readMakerReferences(input, 'card')
  expect(await input.read(entry!.range.offset, entry!.range.length)).toEqual(extension)
  const wardrobe = await readWardrobe(input, 'card')
  expect(wardrobe.outfits[5]!.clothes.parts[0]!.colorInfo.map((c) => c.pattern)).toEqual([
    37, 202, 200, 37,
  ])
  const reopened = await inspectFile(snapshot(copy), 'saved.png')
  expect(reopened.fields.some((f) => f.id === owned)).toBe(false)
})

it('refuses invalid resolver records without disabling unrelated color controls', async () => {
  for (const bad of [
    resolverBytes([original], 2),
    resolverBytes([reference({ Slot: 2147483648 })]),
    resolverBytes([reference({ Property: undefined })]),
    resolverBytes([Uint8Array.from([...original, 0])]),
    encode({ [resolverId]: [0, { info: [decode(original)] }] }),
  ]) {
    const bytes = wardrobeCard({ extension: bad })
    await expect(readMakerReferences(memorySource(bytes), 'card')).rejects.toThrow()
    const asset = await inspectFile(snapshot(new Blob([bytes])), 'invalid.png')
    expect(asset.fields.filter((f) => f.encoding === 'garmentPattern')).toHaveLength(0)
    expect(asset.fields.filter((f) => f.id.startsWith('coordinate.'))).toHaveLength(2520)
    expect(asset.sections.some((s) => s.startsWith('Pattern editing unavailable'))).toBe(true)
  }
})
