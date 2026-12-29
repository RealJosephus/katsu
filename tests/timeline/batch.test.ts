import { expect, test } from 'vitest'
import { readTimeline, verifyTimeline, writeTimeline } from '../../src/timeline'
import { sampleTimeline } from '../fixtures/timeline'

const bytes = (text: string) => new TextEncoder().encode(text)
const xml = new TextDecoder()
  .decode(sampleTimeline())
  .replace('<root ', '\uFEFF<root label="🎞" ')
  .replace('value="1">', 'value="&#49;">')
  .replace('</root>', '<!-- keep -->\r\n</root>')
const source = bytes(xml)
const track = readTimeline(source).tracks[0]!
const a = track.keys[0]!
const b = track.keys[1]!
const both = new Map([
  [b.id, -0],
  [a.id, 0.125125],
])

test('batch saves combine changes with independent UTF-8 positions and widths', () => {
  const output = writeTimeline(source, both)
  expect(output).toEqual(
    bytes(xml.replace('value="&#49;"', 'value="0.125125"').replace('value="0.5"', 'value="-0"')),
  )
  verifyTimeline(source, output, both)
  const reopened = readTimeline(output).tracks[0]!
  expect(reopened.keys.map((k) => k.value)).toEqual([0.125125, -0])
  for (const key of reopened.keys) {
    const start = key.valueOffset!
    expect(output.slice(start, start + key.valueLength)).toEqual(bytes(key.attributes.value!))
  }
  expect(source).toEqual(bytes(xml))
})

test('no-op saves keep entity spelling and never alias the input', () => {
  for (const values of [new Map(), new Map([[a.id, 1]])]) {
    const copy = writeTimeline(source, values)
    expect(copy).toEqual(source)
    expect(copy.buffer).not.toBe(source.buffer)
    verifyTimeline(source, copy, values)
    expect(() => verifyTimeline(source, bytes(xml.replace('&#49;', '1')), values)).toThrow()
  }
})

test('verification detects changes before, between and after allowed spans', () => {
  const saved = writeTimeline(source, both)
  const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(saved)
  for (const changed of [
    text.replace('🎞', '🎥'),
    text.replace('0.125125', '0.125126'),
    text.replace('0.125125', '0.1251250'),
    text.replace('inTangent="1"', 'inTangent="7"'),
    text.replace('time="1.0000076"', 'time="1.0000077"'),
    text.replace('value="-0"', 'value="0"'),
    text.replace('keep', 'swap'),
    text + ' ',
  ])
    expect(() => verifyTimeline(source, bytes(changed), both)).toThrow()
  expect(() => verifyTimeline(source, saved, new Map([[a.id, 0.125125]]))).toThrow()
})

test('batch operations reject unknown keys and unrelated channels', () => {
  const foreign = bytes(xml.replace('owner="Timeline"', 'owner="Extension"'))
  const unknown = new Map([['missing', 0.25]])
  expect(() => writeTimeline(foreign, both)).toThrow(/unsupported/)
  expect(() => verifyTimeline(foreign, foreign, both)).toThrow(/unsupported/)
  expect(() => writeTimeline(source, unknown)).toThrow(/Unknown/)
  expect(() => verifyTimeline(source, source, unknown)).toThrow(/Unknown/)
  expect(() => writeTimeline(source, new Map([[a.id, 1e60]]))).toThrow(/float32/)
})
