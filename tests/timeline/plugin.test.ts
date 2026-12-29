import { decode, encode } from '@msgpack/msgpack'
import { expect, test } from 'vitest'
import {
  readTimelinePlugin,
  writeTimelinePlugin,
  verifyTimelinePlugin,
} from '../../src/timeline/plugin'
import { sampleTimeline } from '../fixtures/timeline'

const sample = new TextDecoder().decode(sampleTimeline())

function join(...parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

// Deliberately wide encodings, a decoy nested string and an opaque extension value.
function wrapped(xml: string) {
  return join(
    new Uint8Array([0xdc, 0, 2, 0xd2, 0, 0, 0, 0, 0xde, 0, 3]),
    encode('before'),
    encode({ sceneInfo: sample }),
    encode('sceneInfo'),
    encode(xml),
    encode('after'),
    new Uint8Array([0xd6, 34, 41, 42, 43, 44]),
  )
}

test('reads only the top-level string in an isolated MessagePack value', () => {
  const text = sample.replace('<root ', '<root label="🎞" ')
  const record = wrapped(text)
  const buffer = join(new Uint8Array([1, 2]), record, new Uint8Array([3]))
  const part = readTimelinePlugin(buffer.subarray(2, buffer.length - 1))
  expect(part.version).toBe(0)
  expect(part.xml).toEqual(new TextEncoder().encode(text))
  expect(record.subarray(part.offset, part.offset + part.length)).toEqual(part.xml)
  const key = part.timeline.tracks[0]!.keys[1]!
  const start = part.offset + key.valueOffset!
  expect(new TextDecoder().decode(record.subarray(start, start + key.valueLength))).toBe('0.5')
  part.xml.fill(0)
  expect(record).toEqual(wrapped(text))
  const changes = new Map([[key.id, 0.125]])
  const changed = writeTimelinePlugin(record, changes)
  verifyTimelinePlugin(record, changed, changes)
  expect(changed).toEqual(wrapped(text.replace('value="0.5"', 'value="0.125"')))
  expect(readTimelinePlugin(changed).timeline.tracks[0]!.keys[1]!.value).toBe(0.125)
})

test.each([255, 65535])('grows a MessagePack string across the %i-byte boundary', (size) => {
  const base =
    '<root><interpolable owner="Timeline" id="timeScale"><keyframe time="1" value="1"/></interpolable></root>'
  const text = base.padEnd(size)
  const before = encode([0, { sceneInfo: text, sibling: 'kept' }])
  const part = readTimelinePlugin(before)
  const id = part.timeline.tracks[0]!.keys[0]!.id
  const changes = new Map([[id, 0.125]])
  const after = writeTimelinePlugin(before, changes)
  expect(after).toEqual(
    encode([0, { sceneInfo: text.replace('value="1"', 'value="0.125"'), sibling: 'kept' }]),
  )
  expect(readTimelinePlugin(after).offset).toBe(part.offset + (size === 255 ? 1 : 2))
  verifyTimelinePlugin(before, after, changes)
})

test('keeps deliberately wide string headers and empty tracks intact', () => {
  const empty = encode([0, { sceneInfo: '<root/>' }])
  expect(readTimelinePlugin(empty).timeline.tracks).toEqual([])
  expect(writeTimelinePlugin(empty, new Map())).toEqual(empty)
  const wide = join(
    empty.subarray(0, empty.length - 8),
    new Uint8Array([0xdb, 0, 0, 0, 7]),
    new TextEncoder().encode('<root/>'),
  )
  const copy = writeTimelinePlugin(wide, new Map())
  expect(copy).toEqual(wide)
  expect(copy.buffer).not.toBe(wide.buffer)
  expect(decode(copy)).toEqual(decode(empty))
  verifyTimelinePlugin(wide, copy, new Map())
  expect(() => verifyTimelinePlugin(wide, empty, new Map())).toThrow(/encoding/)
  expect(() => verifyTimelinePlugin(empty, wide, new Map())).toThrow(/encoding/)
})

test('checks sibling bytes, version encoding, untouched curve data and expected edits independently', () => {
  const record = wrapped(sample)
  const key = readTimelinePlugin(record).timeline.tracks[0]!.keys[0]!
  const changes = new Map([[key.id, 0.5]])
  const output = writeTimelinePlugin(record, changes)
  const sibling = output.slice()
  sibling[sibling.length - 1] = 46
  expect(() => verifyTimelinePlugin(record, sibling, changes)).toThrow(/outside/)
  const version = join(output.subarray(0, 3), new Uint8Array([0]), output.subarray(8))
  expect(() => verifyTimelinePlugin(record, version, changes)).toThrow(/outside/)
  const curve = wrapped(
    sample.replace('value="1">', 'value="0.5">').replace('inTangent="1"', 'inTangent="2"'),
  )
  expect(() => verifyTimelinePlugin(record, curve, changes)).toThrow(/Unexpected/)
  expect(() => verifyTimelinePlugin(record, record, changes)).toThrow(/verification/)
})

test('rejects invalid envelopes, duplicate keys, strings hidden in binary and trailing records', () => {
  const valid = encode([0, { sceneInfo: sample }])
  for (const record of [
    encode([0, {}, null]),
    encode([0, []]),
    encode([-1, { sceneInfo: sample }]),
    encode([1, { sceneInfo: sample }]),
    encode([0, { nested: { sceneInfo: sample } }]),
    encode([0, { sceneInfo: sampleTimeline() }]),
    encode([0, { sceneInfo: '<broken/>' }]),
    valid.subarray(0, valid.length - 1),
    join(
      new Uint8Array([0x92, 0, 0x82]),
      encode('sceneInfo'),
      encode(sample),
      encode('sceneInfo'),
      encode(sample),
    ),
    join(new Uint8Array([0x92, 0, 0x81]), encode('sceneInfo'), new Uint8Array([0xa1, 0xff])),
    join(valid, new Uint8Array([0])),
  ]) {
    expect(() => readTimelinePlugin(record)).toThrow()
    expect(() => writeTimelinePlugin(record, new Map())).toThrow()
    expect(() => verifyTimelinePlugin(valid, record, new Map())).toThrow()
  }
})
