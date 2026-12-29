import { check, packGlb, type Glb, type RecordValue } from '../glb'
import { inspect, type ExpressionKey } from './tracks'

export function readVrma(input: Uint8Array | Glb): {
  version: string
  fields: readonly ExpressionKey[]
} {
  const { tracks } = inspect(input)
  return { version: '1.0', fields: tracks.flatMap((track) => track.keys) }
}

interface Update {
  at: number
  bytes: Uint8Array
}

function bounds(accessor: RecordValue, data: DataView) {
  const result: RecordValue = {}
  for (const name of ['min', 'max']) {
    if (accessor[name] === undefined) continue
    const values = [0, 4, 8].map((at) => data.getFloat32(at, true))
    const select = name === 'min' ? Math.min : Math.max
    for (let at = 0; at < data.byteLength; at += 4) {
      const component = (at / 4) % 3
      const value = data.getFloat32(at, true)
      check(Number.isFinite(value), 'Non-finite expression sample')
      values[component] = select(values[component]!, value)
    }
    result[name] = values
  }
  return result
}

function plan(bytes: Uint8Array, changes: ReadonlyMap<string, number>) {
  const { glb, metadata, data, tracks } = inspect(bytes)
  const { accessors, views, buffer } = data
  let size = glb.binary.length
  let extra = 0
  let found = 0
  const updates: Update[] = []
  const addedSamplers = new Map<RecordValue[], number>()

  for (const track of tracks) {
    const { output, sampler, samplers, channel } = track
    const { offset, length, accessor } = output
    let copy: Uint8Array<ArrayBuffer> | undefined
    for (const key of track.keys) {
      if (!changes.has(key.id)) continue
      found++
      const value = changes.get(key.id)!
      check(
        Number.isFinite(value) && value >= 0 && value <= 1,
        'Weight must be in [0, 1] at ' + key.id,
      )
      const stored = Math.fround(value)
      check(value === 0 || stored !== 0, 'Weight underflows float32 at ' + key.id)
      if (Object.is(stored, key.value)) continue
      copy ??= new Uint8Array(bytes.subarray(offset, offset + length))
      new DataView(copy.buffer).setFloat32(key.offset - offset, value, true)
    }
    if (!copy) continue
    const extrema = bounds(accessor, new DataView(copy.buffer))
    if (!track.splitOutput) {
      metadata.replace(accessor, extrema)
      updates.push({ at: offset - glb.binaryOffset, bytes: copy })
      continue
    }

    // Append only the selected output. The original view may contain other accessors.
    const reference = { output: accessors.length + extra }
    const layout: RecordValue = { bufferView: views.length + extra, ...extrema }
    if (accessor.byteOffset !== undefined) layout.byteOffset = 0
    metadata.append(views, JSON.stringify({ buffer: 0, byteOffset: size, byteLength: length }))
    metadata.append(accessors, metadata.clone(accessor, layout))
    if (track.splitSampler) {
      const index = addedSamplers.get(samplers) ?? samplers.length
      addedSamplers.set(samplers, index + 1)
      metadata.append(samplers, metadata.clone(sampler, reference))
      metadata.replace(channel, { sampler: index })
    } else {
      metadata.replace(sampler, reference)
    }
    updates.push({ at: size, bytes: copy })
    size += length
    extra++
  }
  check(found === changes.size, 'Unknown expression key')
  if (extra) metadata.replace(buffer, { byteLength: size })
  return { glb, tracks, size, updates, json: metadata.render().trimEnd() }
}

export function writeVrma(
  bytes: Uint8Array,
  changes: ReadonlyMap<string, number>,
): Uint8Array<ArrayBuffer> {
  const { glb, size, updates, json } = plan(bytes, changes)
  if (updates.length === 0) return new Uint8Array(bytes)
  const binary = new Uint8Array(size)
  binary.set(glb.binary)
  for (const update of updates) binary.set(update.bytes, update.at)
  return packGlb(json, binary, glb.tail)
}

function equal(a: Uint8Array, b: Uint8Array, label: string) {
  check(a.length === b.length, 'Unexpected length of ' + label)
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) throw new Error('VRMA: Unexpected change in ' + label + ' at ' + i)
  }
}

export function verifyVrma(
  before: Uint8Array,
  after: Uint8Array,
  changes: ReadonlyMap<string, number>,
): void {
  const expected = plan(before, changes)
  if (expected.updates.length === 0) {
    equal(before, after, 'unmodified file')
    return
  }

  // Resolve each key again through the staged file's own channel, sampler and accessor.
  const actual = inspect(after)
  check(actual.tracks.length === expected.tracks.length, 'Expression track count changed')
  for (const [i, track] of expected.tracks.entries()) {
    const keys = actual.tracks[i]!.keys
    check(keys.length === track.keys.length, 'Expression key count changed')
    for (const [j, key] of track.keys.entries()) {
      const read = keys[j]!
      const value = Math.fround(changes.get(key.id) ?? key.value)
      check(read.id === key.id && Object.is(read.value, value), 'Incorrect weight at ' + key.id)
    }
  }

  const padding = (4 - (new TextEncoder().encode(expected.json).length % 4)) % 4
  check(
    actual.glb.json === expected.json + ' '.repeat(padding),
    'Unexpected metadata or reference change',
  )
  equal(actual.glb.tail, expected.glb.tail, 'trailing chunks')
  const { binary } = actual.glb
  check(binary.length === expected.size, 'Unexpected BIN size')
  let at = 0
  for (const update of expected.updates.sort((a, b) => a.at - b.at)) {
    check(at <= update.at, 'Overlapping output ranges')
    equal(
      binary.subarray(at, update.at),
      expected.glb.binary.subarray(at, update.at),
      'unchanged BIN range',
    )
    at = update.at + update.bytes.length
    equal(binary.subarray(update.at, at), update.bytes, 'output at BIN offset ' + update.at)
  }
  equal(binary.subarray(at), expected.glb.binary.subarray(at), 'BIN remainder')
}
