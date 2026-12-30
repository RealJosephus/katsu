import { compareTime, decimalTime, type TimedRecord } from './time'
import type { CurvePoint } from './curve'
import { SaxesParser } from 'saxes'

export type Attributes = Readonly<Record<string, string>>

export interface TimelineKey extends TimedRecord {
  readonly unit: 'seconds'
  readonly sourceTime: string
  readonly attributes: Attributes
  readonly value: number | null
  /** Byte span of the literal value attribute, excluding quotes. */
  readonly valueOffset: number | null
  readonly valueLength: number
  readonly curve: readonly CurvePoint[]
}

export interface TimelineTrack {
  readonly id: string
  readonly owner: string
  readonly channel: string
  readonly attributes: Attributes
  readonly keys: readonly TimelineKey[]
}

interface Span {
  start: number
  end: number
}

interface KeySpan extends Span {
  fields: Partial<Record<keyof CurvePoint, Span>>
  curve: Partial<Record<keyof CurvePoint, Span>>[]
}

interface TrackSpan {
  keys: KeySpan[]
  close: number
  selfClosing: boolean
}

export const maxBytes = 16 * 1024 * 1024

export function decodeXml(bytes: Uint8Array) {
  if (bytes.length > maxBytes) throw new RangeError('Oversized Timeline XML')
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
}

export function floatText(value: number) {
  return Object.is(checkedFloat(value), -0) ? '-0' : String(value)
}

function required(attributes: Attributes, name: string) {
  const value = attributes[name]
  if (!value) throw new Error('Missing Timeline attribute ' + name)
  return value
}

export function checkedFloat(value: number) {
  if (typeof value !== 'number') throw new TypeError('Expected a numeric Timeline value')
  const rounded = Math.fround(value)
  if (!Number.isFinite(rounded) || (value !== 0 && rounded === 0)) {
    throw new RangeError('Timeline value outside float32 range')
  }
  return value
}

export function numberText(value: string) {
  if (value.length > 128 || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) return null
  const n = Number(value)
  if (!Number.isFinite(n) || (n === 0 && /[1-9]/.test(value.split(/[eE]/)[0]!))) return null
  return n
}

function pointField(attributes: Attributes, name: string, tangent = false) {
  const source = required(attributes, name)
  if (tangent && source === 'INF') return Infinity
  if (tangent && source === '-INF') return -Infinity
  const value = numberText(source)
  if (value === null) throw new Error('Invalid curve field ' + name)
  return checkedFloat(value)
}

/** Even an empty path identifies a root object. Never edit it as a scene-wide clock. */
export function isGlobalScope(attributes: Attributes) {
  return (
    attributes.objectIndex === undefined &&
    attributes.guideObjectPath === undefined &&
    attributes.parameter === undefined
  )
}

export function isTimeScale(track: TimelineTrack) {
  return (
    track.owner === 'Timeline' && track.channel === 'timeScale' && isGlobalScope(track.attributes)
  )
}

/** SAX validates the XML. Keep lexical positions in its UTF-16 input for literal splices. */
export function parseXml(xml: string, ids?: readonly (readonly string[])[]) {
  const tracks: TimelineTrack[] = []
  let root: Attributes = {}
  const spans: TrackSpan[] = []
  const parser = new SaxesParser({ xmlns: false })
  const stack: string[] = []
  const encoder = new TextEncoder()
  let charPosition = 0
  let bytePosition = 0
  // SAX visits attributes in source order. Account for each UTF-8 prefix only once.
  function byteAt(index: number) {
    bytePosition += encoder.encode(xml.slice(charPosition, index)).length
    charPosition = index
    return bytePosition
  }
  let elements = 0
  let attributes = 0
  let attrCount = 0
  let start = 0
  let fields: KeySpan['fields'] = {}
  let keyElement = false
  let editableElement = false
  let keys: TimelineKey[] = []
  let curve: CurvePoint[] = []
  parser.on('doctype', () => {
    throw new Error('Document types are not supported in Timeline XML')
  })
  parser.on('xmldecl', ({ encoding }) => {
    if (encoding && encoding.toUpperCase() !== 'UTF-8')
      throw new Error('Expected UTF-8 Timeline XML')
  })
  parser.on('opentagstart', ({ name }) => {
    if (++elements > 400_000 || stack.length >= 64)
      throw new Error('Timeline XML element limit exceeded')
    start = xml.lastIndexOf('<', parser.position - 1)
    attrCount = 0
    fields = {}
    keyElement = name === 'keyframe'
    editableElement =
      (name === 'keyframe' || name === 'curveKeyframe') &&
      tracks.length > 0 &&
      isTimeScale(tracks.at(-1)!)
  })
  parser.on('attribute', ({ name }) => {
    if (++attrCount > 1024 || ++attributes > 1_000_000)
      throw new Error('Timeline XML attribute limit exceeded')
    if (
      (keyElement && name === 'value') ||
      (editableElement &&
        (name === 'value' || name === 'time' || name === 'inTangent' || name === 'outTangent'))
    ) {
      const end = parser.position - 1
      const quote = xml[end]
      if (quote !== '"' && quote !== "'") throw new Error('Invalid XML attribute boundary')
      const open = xml.lastIndexOf(quote, end - 1)
      if (open <= start) throw new Error('Invalid XML attribute start')
      fields[name] = { start: open + 1, end }
    }
  })
  parser.on('opentag', ({ name, attributes, isSelfClosing }) => {
    const parent = stack.at(-1)
    if (parent === undefined && name !== 'root') throw new Error('Expected Timeline root')
    // Opaque extension elements and all their descendants stay outside the editable model.
    if (parent === '') {
      stack.push('')
      return
    }
    const group = parent === 'root' || parent === 'interpolableGroup'
    if (name === 'root') {
      if (parent) throw new Error('Nested Timeline root')
      root = Object.freeze(attributes)
    } else if (name === 'interpolableGroup') {
      if (!group) throw new Error('Misplaced Timeline group')
    } else if (name === 'interpolable') {
      if (!group) throw new Error('Misplaced Timeline track')
      keys = []
      const id = 'track/' + tracks.length
      tracks.push({
        id,
        owner: required(attributes, 'owner'),
        channel: required(attributes, 'id'),
        attributes,
        keys,
      })
      spans.push({ keys: [], close: 0, selfClosing: isSelfClosing })
    } else if (name === 'keyframe') {
      if (parent !== 'interpolable') throw new Error('Misplaced Timeline key')
      const track = tracks.at(-1)!
      const sourceTime = required(attributes, 'time')
      const time = decimalTime(sourceTime)
      const value = attributes.value === undefined ? null : numberText(attributes.value)
      const valueOffset = fields.value ? byteAt(fields.value.start) : null
      const valueLength = fields.value ? byteAt(fields.value.end) - valueOffset! : 0
      if (isTimeScale(track)) {
        if (value === null || !fields.value || !fields.time)
          throw new Error('Invalid timeScale key')
        checkedFloat(value)
      }
      curve = []
      const id = ids?.[tracks.length - 1]?.[keys.length] ?? track.id + '/key/' + keys.length
      keys.push({
        id,
        unit: 'seconds',
        sourceTime,
        time,
        attributes,
        value,
        valueOffset,
        valueLength,
        curve,
      })
      spans.at(-1)!.keys.push({ start, end: 0, fields, curve: [] })
    } else if (name === 'curveKeyframe') {
      if (parent !== 'keyframe') throw new Error('Misplaced Timeline curve point')
      const time = pointField(attributes, 'time')
      if (curve.length && curve.at(-1)!.time >= time) throw new Error('Curve times must increase')
      curve.push({
        time,
        value: pointField(attributes, 'value'),
        inTangent: pointField(attributes, 'inTangent', true),
        outTangent: pointField(attributes, 'outTangent', true),
      })
      if (editableElement) spans.at(-1)!.keys.at(-1)!.curve.push(fields)
    } else {
      stack.push('')
      return
    }
    stack.push(name)
  })
  parser.on('closetag', () => {
    const name = stack.pop()
    if (name === 'keyframe') {
      spans.at(-1)!.keys.at(-1)!.end = parser.position
    } else if (name === 'interpolable') {
      const track = spans.at(-1)!
      track.close = track.selfClosing
        ? parser.position - 2
        : xml.lastIndexOf('<', parser.position - 1)
    }
  })
  parser.write(xml).close()
  for (const track of tracks) {
    for (const key of track.keys) {
      Object.freeze(key.time)
      Object.freeze(key.attributes)
      key.curve.forEach(Object.freeze)
      Object.freeze(key.curve)
      Object.freeze(key)
    }
    Object.freeze(track.keys)
    Object.freeze(track.attributes)
    Object.freeze(track)
  }
  Object.freeze(tracks)
  if (
    ids &&
    (ids.length !== tracks.length ||
      tracks.some((track, i) => ids[i]!.length !== track.keys.length))
  ) {
    throw new Error('Timeline record count changed unexpectedly')
  }
  return { tracks, spans, root }
}

/** Duplicate source records are legal on import. Registering a new one requires a free instant. */
export function insertionIndex(track: TimelineTrack, sourceTime: string, except?: string) {
  const time = decimalTime(sourceTime)
  const native = Math.fround(checkedFloat(Number(sourceTime)))
  let index = track.keys.length
  for (const [i, key] of track.keys.entries()) {
    if (key.id === except) continue
    const order = compareTime(key.time, time)
    if (order === 0) throw new Error('A key already occupies this instant')
    if (Math.fround(Number(key.sourceTime)) === native) {
      throw new Error('Timestamp would collide at native float32 precision')
    }
    if (order > 0) index = Math.min(index, i)
  }
  return index
}
