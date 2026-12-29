import { decodeXml, floatText, isTimeScale, maxBytes, parseXml } from './xml'

/** One pass over source record order, even when the caller supplied edits in reverse. */
export function writeTimeline(
  before: Uint8Array,
  values: ReadonlyMap<string, number>,
): Uint8Array<ArrayBuffer> {
  const xml = decodeXml(before)
  const { tracks, spans } = parseXml(xml)
  const chunks: string[] = []
  let count = 0
  let cursor = 0
  for (const [i, track] of tracks.entries()) {
    if (!isTimeScale(track)) continue
    for (const [j, key] of track.keys.entries()) {
      if (!values.has(key.id)) continue
      count++
      const value = values.get(key.id)!
      if (Object.is(key.value, value)) continue
      const { start, end } = spans[i]!.keys[j]!.fields.value!
      chunks.push(xml.slice(cursor, start), floatText(value))
      cursor = end
    }
  }
  if (count !== values.size) throw new Error('Unknown or unsupported Timeline key')
  if (!chunks.length) return new Uint8Array(before)
  chunks.push(xml.slice(cursor))
  const output = new TextEncoder().encode(chunks.join(''))
  if (output.length > maxBytes) throw new RangeError('Oversized Timeline XML')
  return output
}

function equal(expected: Uint8Array, actual: Uint8Array, offset: number) {
  if (expected.length !== actual.length) throw new Error('Timeline output length mismatch')
  for (let i = 0; i < expected.length; i++) {
    if (expected[i] !== actual[i])
      throw new Error('Unexpected Timeline change at byte ' + (offset + i))
  }
}

/** Resolve UTF-8 byte positions independently in both files and verify every gap. */
export function verifyTimeline(
  before: Uint8Array,
  after: Uint8Array,
  values: ReadonlyMap<string, number>,
): void {
  const input = parseXml(decodeXml(before)).tracks
  const output = parseXml(decodeXml(after)).tracks
  if (input.length !== output.length) throw new Error('Timeline track count changed')
  const encoder = new TextEncoder()
  let count = 0
  let oldPos = 0
  let newPos = 0
  for (const [i, track] of input.entries()) {
    const actual = output[i]!
    if (track.keys.length !== actual.keys.length) throw new Error('Timeline key count changed')
    if (!isTimeScale(track)) continue
    for (const [j, key] of track.keys.entries()) {
      if (!values.has(key.id)) continue
      count++
      const value = values.get(key.id)!
      const updated = actual.keys[j]!
      if (
        !isTimeScale(actual) ||
        updated.id !== key.id ||
        updated.sourceTime !== key.sourceTime ||
        !Object.is(updated.value, value)
      )
        throw new Error('Timeline verification failed at ' + key.id)
      if (Object.is(key.value, value)) continue
      const start = key.valueOffset!
      const target = updated.valueOffset!
      equal(before.subarray(oldPos, start), after.subarray(newPos, target), newPos)
      oldPos = start + key.valueLength
      newPos = target + updated.valueLength
      equal(encoder.encode(floatText(value)), after.subarray(target, newPos), target)
    }
  }
  if (count !== values.size) throw new Error('Unknown or unsupported Timeline key')
  equal(before.subarray(oldPos), after.subarray(newPos), newPos)
}
