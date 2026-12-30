import type { CurvePoint } from './curve'
import {
  decodeXml,
  floatText,
  insertionIndex,
  isTimeScale,
  maxBytes,
  parseXml,
  type Attributes,
  type TimelineTrack,
} from './xml'

export * from './curve'
export * from './time'
export { writeTimeline, verifyTimeline } from './batch'
export {
  isTimeScale,
  maxBytes as maxTimelineBytes,
  type TimelineTrack,
  type TimelineKey,
} from './xml'

export interface Timeline {
  readonly root: Attributes
  readonly tracks: readonly TimelineTrack[]
  serialize(): Uint8Array<ArrayBuffer>
  edit(keyId: string, value: number): Timeline
  retime(keyId: string, sourceTime: string): Timeline
  editCurve(keyId: string, index: number, field: keyof CurvePoint, value: number): Timeline
  register(
    trackId: string,
    sourceTime: string,
    value: number,
    curve?: readonly CurvePoint[],
  ): Timeline
  remove(keyId: string): Timeline
}

const linear: readonly CurvePoint[] = [
  { time: 0, value: 0, inTangent: 0, outTangent: 1 },
  { time: 1, value: 1, inTangent: 1, outTangent: 0 },
]

function tangent(value: number) {
  return value === Infinity ? 'INF' : value === -Infinity ? '-INF' : floatText(value)
}

function pointXml(point: CurvePoint) {
  return (
    '<curveKeyframe time="' +
    floatText(point.time) +
    '" value="' +
    floatText(point.value) +
    '" inTangent="' +
    tangent(point.inTangent) +
    '" outTangent="' +
    tangent(point.outTangent) +
    '" />'
  )
}

const encoder = new TextEncoder()

export function readTimeline(bytes: Uint8Array): Timeline {
  return snapshot(decodeXml(bytes))
}

function snapshot(xml: string, ids?: string[][]): Timeline {
  const { tracks, spans, root } = parseXml(xml, ids)
  function find(keyId: string) {
    for (const [i, track] of tracks.entries()) {
      const j = track.keys.findIndex((key) => key.id === keyId)
      if (j === -1) continue
      if (!isTimeScale(track)) throw new Error('Unsupported Timeline channel')
      return { i, j, span: spans[i]!.keys[j]!, key: track.keys[j]! }
    }
    throw new Error('Unknown Timeline key')
  }
  // Splice only the changed interval. The parser sees the complete new document
  // before the snapshot is published. Preserve record IDs across insertion and deletion.
  function replace(start: number, end: number, content: string, keyIds: string[][]) {
    const changed = xml.slice(0, start) + content + xml.slice(end)
    if (encoder.encode(changed).length > maxBytes) throw new RangeError('Oversized Timeline XML')
    return snapshot(changed, keyIds)
  }
  function identities() {
    return tracks.map((track) => track.keys.map((key) => key.id))
  }
  const doc: Timeline = {
    root,
    tracks,
    serialize: () => encoder.encode(xml),
    edit(keyId, value) {
      const { i, j, key, span } = find(keyId)
      if (Object.is(key.value, value)) return doc
      const { start, end } = span.fields.value!
      const result = replace(start, end, floatText(value), identities())
      const updated = result.tracks[i]!.keys[j]!
      if (!Object.is(updated.value, value) || updated.sourceTime !== key.sourceTime) {
        throw new Error('Timeline value verification failed')
      }
      return result
    },
    retime(keyId, sourceTime) {
      const { i, j, key, span } = find(keyId)
      if (key.sourceTime === sourceTime) return doc
      insertionIndex(tracks[i]!, sourceTime, keyId)
      const { start, end } = span.fields.time!
      const result = replace(start, end, sourceTime, identities())
      if (result.tracks[i]!.keys[j]!.sourceTime !== sourceTime) {
        throw new Error('Timeline timestamp verification failed')
      }
      return result
    },
    editCurve(keyId, index, field, value) {
      const { i, j, key, span } = find(keyId)
      const point = span.curve[index]
      if (!Number.isInteger(index) || !point || !Object.hasOwn(point, field)) {
        throw new Error('Unknown curve field')
      }
      if (Object.is(key.curve[index]![field], value)) return doc
      const { start, end } = point[field]!
      const text =
        field === 'inTangent' || field === 'outTangent' ? tangent(value) : floatText(value)
      const result = replace(start, end, text, identities())
      if (!Object.is(result.tracks[i]!.keys[j]!.curve[index]![field], value)) {
        throw new Error('Timeline curve verification failed')
      }
      return result
    },
    register(trackId, sourceTime, value, curve = linear) {
      const i = tracks.findIndex((track) => track.id === trackId)
      const track = tracks[i]
      if (!track || !isTimeScale(track)) throw new Error('Expected a timeScale track')
      if (curve.length < 2 || curve.length > 4096) throw new RangeError('Invalid curve length')
      const at = insertionIndex(track, sourceTime)
      const keyIds = identities()
      keyIds[i]!.splice(at, 0, trackId + '/added/' + crypto.randomUUID())
      const element =
        '<keyframe time="' +
        sourceTime +
        '" value="' +
        floatText(value) +
        '">' +
        curve.map(pointXml).join('') +
        '</keyframe>'
      const { keys, close, selfClosing } = spans[i]!
      const start = keys[at]?.start ?? close
      return selfClosing
        ? replace(start, start + 2, '>' + element + '</interpolable>', keyIds)
        : replace(start, start, element, keyIds)
    },
    remove(keyId) {
      const { i, j, span } = find(keyId)
      const keyIds = identities()
      keyIds[i]!.splice(j, 1)
      return replace(span.start, span.end, '', keyIds)
    },
  }
  return Object.freeze(doc)
}

export function editKey(bytes: Uint8Array, keyId: string, value: number): Uint8Array<ArrayBuffer> {
  return readTimeline(bytes).edit(keyId, value).serialize()
}
