import { describe, expect, it } from 'vitest'
import { cardKind } from '../../src/formats/kk/png'
import { sampleCard } from '../fixtures/kk'
import { readOutfit, renameOutfit, verifyOutfit } from '../../src/formats/outfit'
import { sampleOutfit } from '../fixtures/outfit'
import { memorySource } from '../../src/io/source'

const original = sampleOutfit()
const nameOffset = 100
const payload = nameOffset + 1 + 6
const extension = payload + 4 + new DataView(original.buffer).getUint32(payload, true)

describe('native outfit names', () => {
  it('distinguishes outfits from character cards and ordinary images', async () => {
    expect(await cardKind(memorySource(original))).toBe('outfit')
    expect(() => readOutfit(sampleCard())).toThrow(/marker/)
    await expect(cardKind(memorySource(original.slice(0, 69)))).rejects.toThrow()
    expect(readOutfit(original)).toMatchObject({
      version: 'KK 0.0.0',
      name: 'Travel',
      offset: nameOffset,
      nameLength: 7,
      clothes: 9,
      accessories: 20,
      useMakeup: false,
      extension: { version: 3, offset: extension + 13 },
    })
  })

  it.each([
    ['', [0]],
    ['Road', [4]],
    ['\u00e9\u{1f3a5}', [6]],
    ['\ufeffA', [4]],
    ['a'.repeat(127), [127]],
    ['\u00e9'.repeat(64), [128, 1]],
    ['a'.repeat(16383), [255, 127]],
    ['a'.repeat(16384), [128, 128, 1]],
  ] as const)('uses the UTF-8 byte length at boundary %#', (name, prefix) => {
    const after = renameOutfit(original, name)
    const text = new TextEncoder().encode(name)
    expect(after.slice(0, nameOffset)).toEqual(original.slice(0, nameOffset))
    expect(Array.from(after.subarray(nameOffset, nameOffset + prefix.length))).toEqual(prefix)
    expect(
      after.slice(nameOffset + prefix.length, nameOffset + prefix.length + text.length),
    ).toEqual(text)
    expect(after.slice(nameOffset + prefix.length + text.length)).toEqual(original.slice(payload))
    verifyOutfit(original, after, name)
    expect(readOutfit(after).name).toBe(name)
    const again = renameOutfit(after, 'Next')
    verifyOutfit(after, again, 'Next')
    expect(renameOutfit(again, 'Travel')).toEqual(original)
    expect(original).toEqual(sampleOutfit())
  })

  it('preserves a missing or unversioned extension and uses independent output storage', () => {
    const noExtension = original.slice(0, extension)
    const legacy = new Uint8Array([
      ...original.slice(0, extension + 5),
      ...original.slice(extension + 9),
    ])
    expect(readOutfit(noExtension).extension).toBeUndefined()
    expect(readOutfit(legacy).extension?.version).toBeNull()
    for (const input of [noExtension, legacy, original]) {
      const raw = Buffer.concat([Buffer.of(1, 2), input, Buffer.of(3)]).subarray(2, -1)
      const same = renameOutfit(raw, 'Travel')
      expect(same).toEqual(input)
      expect(same.buffer).not.toBe(raw.buffer)
      const updated = renameOutfit(raw, 'New')
      verifyOutfit(raw, updated, 'New')
      expect(updated.slice(nameOffset + 4)).toEqual(input.slice(payload))
    }
  })

  it('rejects invalid string lengths, invalid UTF-8 and unpaired surrogates', () => {
    for (const prefix of [
      [0x80, 0],
      [0x80, 0x80, 0x80, 0x80, 0x08],
      [0xff, 0xff, 0xff, 0xff, 0xff],
      [1, 0xc0],
      [0x80, 0x40],
    ]) {
      const bad = original.slice()
      bad.set(prefix, nameOffset)
      expect(() => renameOutfit(bad, 'Repair')).toThrow(/byte/)
    }
    expect(() => renameOutfit(original, '\ud800')).toThrow(/UTF-8/)
  })

  it('rejects bad sections, flags, extension framing, truncation and trailing bytes', () => {
    const view = new DataView(original.buffer)
    const accessory = payload + 8 + view.getUint32(payload + 4, true)
    const toggle = accessory + 4 + view.getUint32(accessory, true)
    for (const pos of [
      0,
      69,
      74,
      95,
      payload + 3,
      payload + 7,
      payload + 8,
      accessory + 3,
      toggle,
      toggle + 4,
      extension,
      extension + 5,
      extension + 12,
      extension + 13,
    ]) {
      const bad = original.slice()
      bad[pos] = 0xff
      expect(() => readOutfit(bad), 'byte ' + pos).toThrow(/byte/)
    }
    for (const stop of [
      69,
      100,
      103,
      payload + 2,
      toggle,
      extension - 1,
      extension + 3,
      extension + 8,
      original.length - 1,
    ]) {
      expect(() => readOutfit(original.subarray(0, stop))).toThrow(/byte/)
    }
    expect(() =>
      readOutfit(new Uint8Array(original.length + 1).map((_, i) => original[i] ?? 0)),
    ).toThrow()
  })

  it('rejects a stale name and changed side data even when the file still opens', () => {
    expect(() => verifyOutfit(original, original, 'Next')).toThrow(/name/)
    for (const pos of [45, original.length - 1]) {
      const changed = original.slice()
      changed[pos] = changed[pos]! ^ 1
      expect(readOutfit(changed).name).toBe('Travel')
      expect(() => verifyOutfit(original, changed, 'Travel')).toThrow(/byte/)
    }
    expect(() => verifyOutfit(original, original.slice(0, extension), 'Travel')).toThrow()
  })
})
