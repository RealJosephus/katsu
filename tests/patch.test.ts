import { expect, it } from 'vitest'
import { span } from '../src/io/source'
import { patch, snapshot, verifyPatch } from '../src/io/patch'
import { sampleMotion } from './fixtures/vmd'

it('rejects a stale FOV, a projection change and a lossy 196-byte camera rewrite', async () => {
  const bytes = sampleMotion()
  const original = snapshot(new Blob([bytes]))
  const expected = [{ at: span(original, 179, 4), data: new Uint8Array([42, 0, 0, 0]) }]
  const saved = patch(original, expected)
  const actual = new Uint8Array(await saved.arrayBuffer())
  const independent = sampleMotion()
  independent[179] = 42
  expect(actual).toEqual(independent)
  expect(await verifyPatch(original, saved, expected)).toBe(1)
  await expect(verifyPatch(original, original.blob, expected)).rejects.toThrow('byte 179')
  const broken = actual.slice()
  broken[183] = 0
  await expect(verifyPatch(original, new Blob([broken]), expected)).rejects.toThrow('byte 183')
  const reduced = broken.slice(0, 196)
  reduced.fill(0, 184)
  await expect(verifyPatch(original, new Blob([reduced]), expected)).rejects.toThrow('196')
  for (const field of [184, 216]) {
    const missing = actual.slice()
    missing[field] = 0
    await expect(verifyPatch(original, new Blob([missing]), expected)).rejects.toThrow(
      'byte ' + field,
    )
  }
  expect(await verifyPatch(original, patch(original, []), [])).toBe(0)
})

it('copies unchanged ranges around an edit that crosses a verification window', async () => {
  const source = snapshot(new Blob([new Uint8Array(1024 * 1024 + 15)]))
  const edit = { at: span(source, 1024 * 1024 - 2, 4), data: Uint8Array.of(1, 2, 3, 4) }
  const copy = patch(source, [edit])
  expect(await verifyPatch(source, copy, [edit])).toBe(4)
  expect(() => patch(source, [edit, edit])).toThrow('Overlapping')
  expect(() => patch(snapshot(source.blob), [edit])).toThrow('version')
  expect(() => patch(source, [{ ...edit, data: Uint8Array.of(1) }])).toThrow('fixed-width')
})
