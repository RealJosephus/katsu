import { expect, test } from 'vitest'
import { inspectFile, prepareCopy, verifyCopy } from '../../../src/document/files'
import { checkedValue } from '../../../src/document/workspace'
import { snapshot } from '../../../src/io/patch'
import { parseGlb, packGlb } from '../../../src/formats/glb'
import { renameAvatar, verifyAvatar } from '../../../src/formats/vrm'
import { kite } from './kite'

test.each([false, true])(
  'edits only the original VRM name token and reopens twice (legacy %s)',
  async (legacy) => {
    const sample = kite(legacy)
    sample.meta.extras = { label: '★', serial: 7 }
    sample.meta[legacy ? 'title' : 'name'] = 'Star'
    sample.root.extras = { label: 'Star', name: 'Star', title: 'Star' }
    const { binary, json } = parseGlb(sample.bytes())
    const tail = Uint8Array.of(4, 0, 0, 0, 1, 2, 3, 4, 0xde, 0xad, 0xbe, 0xef)
    const source = packGlb(
      json
        .trimEnd()
        .replace('"serial":7', '"serial":9007199254740993')
        .replace('"Star"', '"St\\u0061r"'),
      binary,
      tail,
    )
    const asset = await inspectFile(snapshot(new Blob([source])), 'Avatar.bin')
    expect(asset.format).toBe('vrm')
    expect(asset.avatar?.version).toBe(legacy ? '0.x' : '1.0')
    expect(asset.fields[0]!.value).toBe('Star')
    const at = asset.fields[0]!.offset
    expect(new TextDecoder().decode(source.subarray(at, at + 11))).toBe('"St\\u0061r"')
    expect(renameAvatar(source, 'Star')).toEqual(source)
    const name = 'A "comet" ☄️'
    const edit = [{ field: 'name', value: name }]
    const saved = await prepareCopy(asset.source, edit)
    const bytes = new Uint8Array(await saved.copy.arrayBuffer())
    const after = parseGlb(bytes)
    expect(after.json.trimEnd()).toBe(
      parseGlb(source).json.trimEnd().replace('"St\\u0061r"', JSON.stringify(name)),
    )
    expect(after.binary).toEqual(binary)
    expect(after.tail).toEqual(tail)
    const reopened = await inspectFile(snapshot(saved.copy), 'New.vrm')
    expect(reopened.avatar?.authors).toEqual(asset.avatar?.authors)
    expect(reopened.avatar?.name).toBe(name)
    const again = await prepareCopy(reopened.source, [{ field: 'name', value: 'Star' }])
    expect((await inspectFile(snapshot(again.copy), 'Next.vrm')).avatar?.name).toBe('Star')
    const wrong = packGlb(after.json.replace('9007199254740993', '9007199254740992'), binary, tail)
    await expect(verifyCopy(asset, new Blob([wrong]), edit)).rejects.toThrow('metadata')
    for (const p of [after.binaryOffset, bytes.length - 1]) {
      const damaged = bytes.slice()
      damaged[p] = damaged[p]! ^ 1
      expect(() => verifyAvatar(source, damaged, name)).toThrow(/BIN|trailing/)
    }
    expect(() => verifyAvatar(source, source, name)).toThrow('Incorrect')
  },
)

test.each(['\n', '\n  ', '    ', '  \n', '\t   '])(
  'preserves JSON whitespace before final alignment %j',
  (suffix) => {
    const { json, binary } = parseGlb(kite().bytes())
    const before = packGlb(json.trimEnd() + suffix, binary)
    const updated = renameAvatar(before, 'abc')
    verifyAvatar(before, updated, 'abc')
    const after = renameAvatar(updated, 'Second')
    verifyAvatar(updated, after, 'Second')
    expect(after).toEqual(before)
  },
)

test('checks the original generation, Unicode and ambiguous metadata before applying changes', async () => {
  const legacy = kite(true)
  expect(
    checkedValue('vrm', '', { id: 'name', value: '', label: '', offset: 0, allowEmpty: true }),
  ).toBe('')
  delete legacy.meta.title
  const source = legacy.bytes()
  const asset = await inspectFile(snapshot(new Blob([source])), 'Old.vrm')
  expect(asset.fields).toEqual([])
  expect(() => renameAvatar(source, 'New')).toThrow('Missing avatar title')
  const current = kite()
  expect(() => renameAvatar(current.bytes(), '')).toThrow('Enter an avatar name')
  expect(() => checkedValue('vrm', '\ud800')).toThrow('Unicode')
  const { json, binary } = parseGlb(current.bytes())
  const bad = packGlb(json.replace('"name":"Second"', '"name":"Other","name":"Second"'), binary)
  expect(() => renameAvatar(bad, 'Third')).toThrow('Duplicate JSON property')
  current.extensions.VRMC_vrm_animation = {}
  await expect(inspectFile(snapshot(new Blob([current.bytes()])), 'Both.vrm')).rejects.toThrow(
    'Ambiguous',
  )
})
