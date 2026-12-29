import { expect, test } from 'vitest'
import { History } from '../../src/document/history'
import {
  collisions,
  curveValue,
  decimalTime,
  difference,
  editKey,
  frameAt,
  rational,
  readTimeline,
  timeScaleSampler,
} from '../../src/timeline'
import { sampleTimeline } from '../fixtures/timeline'

const bytes = (text: string) => new TextEncoder().encode(text)
const text = (xml: Uint8Array) => new TextDecoder().decode(xml)
const source = text(sampleTimeline())
const parse = (xml: string) => readTimeline(bytes(xml))

test('independent source keys survive editing, display rate changes and native reload', () => {
  const original = sampleTimeline()
  const track = readTimeline(original).tracks[0]!
  const a = track.keys[0]!
  const b = track.keys[1]!
  expect(a.id).not.toBe(b.id)
  expect(a.unit).toBe('seconds')
  expect(difference(b.time, a.time)).toEqual(rational(19n, 2500000n))
  for (const rate of [30, 48000]) {
    expect(collisions(track, rate)).toEqual([
      { frame: BigInt(rate), keyIds: [a.id, b.id], extra: 1 },
    ])
  }
  expect(frameAt(b.time, 1_000_000)).toBe(1000008n)
  expect(collisions(track, 1_000_000)).toEqual([])
  const first = editKey(original, b.id, 0.875)
  const both = editKey(first, a.id, 0.625)
  const reopened = readTimeline(both).tracks[0]!
  expect(reopened.keys).toEqual([
    { ...a, attributes: { ...a.attributes, value: '0.625' }, value: 0.625, valueLength: 5 },
    {
      ...b,
      attributes: { ...b.attributes, value: '0.875' },
      value: 0.875,
      valueLength: 5,
      valueOffset: b.valueOffset! + 4,
    },
  ])
  expect(timeScaleSampler(reopened)(decimalTime('1.0000038'))).toBe(0.75)
  expect(first).toEqual(bytes(source.replace('value="0.5"', 'value="0.875"')))
  expect(original).toEqual(sampleTimeline())
})

test('literal value splices preserve XML syntax, BOM, comments, escaped entities and opaque descendants', () => {
  const prefix =
    '\uFEFF<?xml version="1.0" encoding="UTF-8"?>\r\n<root><!-- value="1" -->' +
    '<future><interpolable id="timeScale" owner="Timeline"><keyframe time="1" value="9"/></interpolable></future>' +
    '<interpolableGroup name="🌐 &amp; ☀"><interpolable owner="Timeline" id="timeScale">' +
    '<keyframe label="value=&quot;1&quot;" time="1E-5" value = \''
  const suffix = "' custom='3' /></interpolable></interpolableGroup></root>\r\n"
  const input = bytes(prefix + '&#x31;.00' + suffix)
  const doc = readTimeline(input)
  expect(doc.tracks).toHaveLength(1)
  const key = doc.tracks[0]!.keys[0]!
  expect(key.attributes.label).toBe('value="1"')
  expect(key.valueOffset).toBe(bytes(prefix).length)
  expect(key.valueLength).toBe(bytes('&#x31;.00').length)
  expect(doc.edit(key.id, 1)).toBe(doc)
  expect(doc.serialize()).toEqual(input)
  expect(doc.edit(key.id, -0).serialize()).toEqual(bytes(prefix + '-0' + suffix))
  expect(doc.remove(key.id).serialize()).toEqual(
    bytes(
      prefix.slice(0, prefix.lastIndexOf('<keyframe')) +
        suffix.slice(suffix.indexOf('</interpolable>')),
    ),
  )
})

test('record IDs survive insertion, deletion and undo while sampling remains read-only', () => {
  const doc = readTimeline(sampleTimeline())
  const history = new History(doc)
  const track = doc.tracks[0]!
  const a = track.keys[0]!
  const b = track.keys[1]!
  expect(timeScaleSampler(track)(decimalTime('1.0000038'))).toBe(0.75)
  expect(doc.serialize()).toEqual(sampleTimeline())
  const inserted = doc.register(track.id, '1.0000038', 0.125)
  const id = inserted.tracks[0]!.keys[1]!.id
  expect(inserted.tracks[0]!.keys.map((k) => k.id)).toEqual([a.id, id, b.id])
  expect(inserted.remove(id).serialize()).toEqual(doc.serialize())
  history.commit(inserted)
  const changed = inserted.remove(a.id).edit(b.id, 2.5)
  history.commit(changed)
  expect(
    readTimeline(changed.serialize()).tracks[0]!.keys.map((k) => [k.sourceTime, k.value]),
  ).toEqual([
    ['1.0000038', 0.125],
    ['1.0000076', 2.5],
  ])
  history.undo()
  expect(history.current).toBe(inserted)
  history.undo()
  expect(history.current.serialize()).toEqual(sampleTimeline())
  history.redo()
  expect(history.current.tracks[0]!.keys[1]!.id).toBe(id)
})

test('retiming crosses a neighbor without reordering source records or changing their identity', () => {
  const doc = readTimeline(sampleTimeline())
  const old = doc.tracks[0]!
  const retimed = doc.retime(old.keys[1]!.id, '-2.0E-1')
  const track = readTimeline(retimed.serialize()).tracks[0]!
  expect(track.keys.map((k) => k.id)).toEqual(old.keys.map((k) => k.id))
  expect(track.keys.map((k) => k.sourceTime)).toEqual(['1', '-2.0E-1'])
  const sample = timeScaleSampler(track)
  expect(sample(decimalTime('1.5'))).toBe(1)
  expect(sample(decimalTime('0.4'))).toBe(0.75)
  expect(sample(decimalTime('-2.0E-1'))).toBe(0.5)
  expect(sample(decimalTime('-1'))).toBe(0.5)
  expect(retimed.serialize()).toEqual(bytes(source.replace('time="1.0000076"', 'time="-2.0E-1"')))
})

test('duplicate instants remain individually editable and cannot be silently sampled', () => {
  const doc = parse(source.replace('time="1.0000076"', 'time="1.000"'))
  const track = doc.tracks[0]!
  expect(collisions(track, 30)).toEqual([])
  expect(doc.edit(track.keys[1]!.id, 2).tracks[0]!.keys.map((k) => k.value)).toEqual([1, 2])
  expect(() => timeScaleSampler(track)).toThrow(/Ambiguous/)
  expect(() => doc.register(track.id, '1E0', 2)).toThrow(/occupies/)
})

test('multi-segment curves retain tangent direction, hold steps and overshoot', () => {
  const empty = parse('<root><interpolable owner="Timeline" id="timeScale" /></root>')
  const trackId = empty.tracks[0]!.id
  const curve = [
    { time: 0, value: 0, inTangent: 0, outTangent: 16 },
    { time: 0.5, value: 1, inTangent: 0, outTangent: -Infinity },
    { time: 1, value: 0, inTangent: Infinity, outTangent: 0 },
  ]
  const doc = empty.register(trackId, '0', 0, curve).register(trackId, '2', 1)
  const track = readTimeline(doc.serialize()).tracks[0]!
  const key = track.keys[0]!
  expect(key.curve).toEqual(curve)
  expect(curveValue(key.curve, -0.1)).toBe(0)
  expect(curveValue(key.curve, 0.5)).toBe(1)
  expect(curveValue(key.curve, 0.75)).toBe(1)
  expect(curveValue(key.curve, 1)).toBe(0)
  const sample = timeScaleSampler(track)
  expect(sample(decimalTime('0.5'))).toBe(1.5)
  expect(sample(decimalTime('1.5'))).toBe(1)
  expect(sample(decimalTime('2'))).toBe(1)
})

test('editing a curve replaces only its selected field', () => {
  const doc = readTimeline(sampleTimeline())
  const id = doc.tracks[0]!.keys[0]!.id
  const changed = doc.editCurve(id, 0, 'outTangent', Infinity)
  expect(changed.serialize()).toEqual(bytes(source.replace('outTangent="1"', 'outTangent="INF"')))
  const restored = changed.editCurve(id, 0, 'outTangent', 1)
  expect(restored.serialize()).toEqual(sampleTimeline())
  expect(() => doc.editCurve(id, 2, 'value', 0)).toThrow(/field/)
  expect(() => doc.editCurve(id, 1, 'time', -1)).toThrow(/increase/)
  expect(() => doc.editCurve(id, 1, 'value', Infinity)).toThrow(/float32/)
})

test('foreign owners and vector-valued channels remain opaque to numeric edits', () => {
  for (const xml of [
    source.replace('owner="Timeline"', 'owner="Extension"'),
    source
      .replace('id="timeScale"', 'id="guideObjectPos"')
      .replace('value="0.5"', 'valueX="2" valueY="1" valueZ="3"'),
  ]) {
    const doc = parse(xml)
    const track = doc.tracks[0]!
    const id = track.keys[1]!.id
    expect(() => doc.edit(id, 3)).toThrow(/channel/)
    expect(() => doc.remove(id)).toThrow(/channel/)
    expect(() => doc.retime(id, '2')).toThrow(/channel/)
    expect(() => doc.register(track.id, '2', 3)).toThrow(/timeScale/)
    expect(() => timeScaleSampler(track)).toThrow(/timeScale/)
    expect(doc.serialize()).toEqual(bytes(xml))
  }
})

test('writes reject invalid values, colliding native positions, unsupported records and XML injection', () => {
  const doc = readTimeline(sampleTimeline())
  const track = doc.tracks[0]!
  const id = track.keys[1]!.id
  for (const value of [Infinity, -Infinity, NaN, 1e39, -1e-60]) {
    expect(() => doc.edit(id, value)).toThrow(/float32/)
    expect(() => doc.register(track.id, '2', value)).toThrow(/float32/)
  }
  for (const source of ['1', '1.000000001', '1e60', '1e-60', '0" other="0']) {
    expect(() => doc.retime(id, source)).toThrow()
    expect(() => doc.register(track.id, source, 1)).toThrow()
  }
  expect(() => doc.edit('missing', 0)).toThrow(/Unknown/)
  expect(doc.serialize()).toEqual(sampleTimeline())
})

test('truncation, invalid syntax, malformed numbers and resource limits fail before publication', () => {
  for (const invalid of [
    source.slice(0, -2),
    '<!DOCTYPE root [<!ENTITY x "test">]><root/>',
    '<?xml version="1.0" encoding="utf-16"?><root/>',
    '<other/>',
    '<root><keyframe time="1" value="0"/></root>',
    '<root>' + '<deep>'.repeat(64) + '</deep>'.repeat(64) + '</root>',
    '<root ' + Array.from({ length: 1025 }, (_, i) => 'a' + i + '="0"').join(' ') + '/>',
    source.replace('value="0.5"', 'value="0.5" value="1"'),
    source.replace('value="0.5"', 'value="NaN"'),
    source.replace('value="0.5"', 'value="1e-9999"'),
    source.replace('inTangent="1"', 'inTangent="NaN"'),
    source.replace('time="1.0000076"', 'time="0x1"'),
    source.replace('time="1.0000076"', 'time="1e-9999"'),
  ])
    expect(() => parse(invalid)).toThrow()
  expect(() => readTimeline(new Uint8Array([0xfe, 0xff]))).toThrow()
  expect(() => readTimeline(new Uint8Array(16 * 1024 * 1024 + 1))).toThrow(/Oversized/)
})
