import { encode } from '@msgpack/msgpack'
import { readCharacterList } from './characterList'
import { makeupFields, vector4 } from './makeup'
import { PackedReader } from './pack'

export const facePresetList = 'face_preset_50'
export const makerHeadIds = [0, 200, 201] as const

/** The head ID is a category 416 key, not an index into either archive. */
export function readFacePresetList(bytes: Uint8Array) {
  const names = new Set<string>()
  return readCharacterList(
    bytes,
    {
      category: 416,
      distribution: 50,
      script: facePresetList,
      columns: ['ID', 'Kind', 'Possess', 'Name', 'MainManifest', 'MainAB', 'MainData'],
      ids: makerHeadIds,
    },
    (id, get) => {
      const name = get('MainData')
      if (
        get('ID') !== String(id) ||
        get('Kind') !== '0' ||
        get('Possess') !== '1' ||
        !get('Name') ||
        get('MainManifest') !== 'add50' ||
        get('MainAB') !== 'chara/face_preset_50.unity3d' ||
        !/^preset_head_[0-9]{2}$/.test(name) ||
        names.has(name)
      )
        throw new Error('Invalid Maker face preset entry: ' + id)
      names.add(name)
      return name
    },
  )
}

type Read = (reader: PackedReader) => unknown
type Schema = Readonly<Record<string, Read>>

const scalar = (r: PackedReader) => r.float()
const integer = (r: PackedReader) => r.int32()
const foreground: Read = (r) => {
  if (r.natural() > 2) r.fail('Invalid foreground setting')
}

function version(expected: string): Read {
  return (r) => {
    if (r.string() !== expected) r.fail('Unexpected Maker face version')
  }
}

function array(count: number, read: Read): Read {
  return (r) => {
    if (r.array() !== count) r.fail('Unexpected Maker face array length')
    for (let i = 0; i < count; i++) read(r)
  }
}

// A reset replaces the entire face. Refuse an unrecognized member at any
// depth rather than silently discarding data from a different schema.
function record<T extends Schema>(
  schema: T,
  save?: (key: string, start: number, end: number) => void,
) {
  return (r: PackedReader) => {
    const pending = new Set(Object.keys(schema))
    const values: Record<string, unknown> = {}
    r.map((key) => {
      if (!pending.delete(key)) r.fail('Unexpected Maker face field: ' + key)
      const start = r.offset
      values[key] = schema[key]!(r)
      save?.(key, start, r.offset)
    })
    if (pending.size) r.fail('Missing Maker face field: ' + pending.values().next().value)
    return values as { readonly [K in keyof T]: ReturnType<T[K]> }
  }
}

const color = vector4
const pupil = record({
  id: integer,
  baseColor: color,
  subColor: color,
  gradMaskId: integer,
  gradBlend: scalar,
  gradOffsetY: scalar,
  gradScale: scalar,
})
function pupils(r: PackedReader) {
  if (r.array() !== 2) r.fail('Unexpected Maker pupil count')
  return [pupil(r), pupil(r)] as const
}
const makeup = record({
  version: version('0.0.0'),
  ...makeupFields,
})

const face = {
  version: version('0.0.2'),
  shapeValueFace: array(52, scalar),
  headId: integer,
  skinId: integer,
  detailId: integer,
  detailPower: scalar,
  cheekGlossPower: scalar,
  eyebrowId: integer,
  eyebrowColor: color,
  noseId: integer,
  pupil: pupils,
  hlUpId: integer,
  hlUpColor: color,
  hlDownId: integer,
  hlDownColor: color,
  whiteId: integer,
  whiteBaseColor: color,
  whiteSubColor: color,
  pupilWidth: scalar,
  pupilHeight: scalar,
  pupilX: scalar,
  pupilY: scalar,
  hlUpY: scalar,
  hlDownY: scalar,
  eyelineUpId: integer,
  eyelineUpWeight: scalar,
  eyelineDownId: integer,
  eyelineColor: color,
  moleId: integer,
  moleColor: color,
  moleLayout: vector4,
  lipLineId: integer,
  lipLineColor: color,
  lipGlossPower: scalar,
  doubleTooth: (r) => r.boolean(),
  baseMakeup: makeup,
  foregroundEyes: foreground,
  foregroundEyebrow: foreground,
} satisfies Schema

const featureKeys = [
  'headId',
  'eyebrowId',
  'eyebrowColor',
  'noseId',
  'pupil',
  'hlUpId',
  'hlUpColor',
  'hlDownId',
  'hlDownColor',
  'whiteId',
  'whiteBaseColor',
  'whiteSubColor',
  'eyelineUpId',
  'eyelineUpWeight',
  'eyelineDownId',
  'eyelineColor',
  'doubleTooth',
] as const
export type FaceFeatures = {
  readonly [K in (typeof featureKeys)[number]]: ReturnType<(typeof face)[K]>
}

const preset: Schema = {
  ...face,
  version: version('0.0.1'),
  hlUpX: scalar,
  hlDownX: scalar,
  hlUpScale: scalar,
  hlDownScale: scalar,
}

function faceSlots(bytes: Uint8Array) {
  const reader = new PackedReader(bytes, 0)
  let start = 0,
    end = 0
  const parsed = record(face, (key, from, to) => {
    if (key === 'headId') {
      start = from
      end = to
    }
  })(reader)
  reader.finish()
  const values = Object.fromEntries(featureKeys.map((key) => [key, parsed[key]])) as FaceFeatures
  const { baseMakeup, moleId, moleColor, moleLayout, lipLineId, lipLineColor } = parsed
  return {
    values,
    start,
    end,
    baseMakeup,
    lipGlossPower: parsed.lipGlossPower,
    markings: { moleId, moleColor, moleLayout, lipLineId, lipLineColor },
  }
}

export function readFaceAppearance(bytes: Uint8Array) {
  const { values, baseMakeup, lipGlossPower, markings } = faceSlots(bytes)
  return { features: values, baseMakeup, lipGlossPower, markings }
}

export function readFaceFeatures(bytes: Uint8Array) {
  return faceSlots(bytes).values
}

export function readFaceHead(bytes: Uint8Array) {
  return readFaceFeatures(bytes).headId
}

/** Choosing a head changes only the ID. In particular it does not apply
 * the separate default-face command, even when the new ID takes more bytes. */
export function changeFaceHead(bytes: Uint8Array<ArrayBuffer>, value: number) {
  const {
    values: { headId: head },
    start,
    end,
  } = faceSlots(bytes)
  for (const id of [head, value])
    if (!makerHeadIds.some((key) => key === id)) throw new Error('Unsupported Maker head ID')
  const previous = encode(head)
  if (end - start !== previous.length || previous.some((byte, i) => bytes[start + i] !== byte))
    throw new Error('Unsupported Maker head encoding')
  if (value === head) return bytes
  const next = encode(value)
  const result = new Uint8Array(bytes.length + next.length - previous.length)
  result.set(bytes.subarray(0, start))
  result.set(next, start)
  result.set(bytes.subarray(end), start + next.length)
  return result
}

/** The player upgrades both vertical highlights to 0.5 even when the
 * legacy preset carries non-default values. Preserve the remaining typed
 * records, including float32 zeros and ones, without JS number inference. */
export function upgradeFacePreset(bytes: Uint8Array, head: number) {
  const reader = new PackedReader(bytes, 0)
  const fields = new Map<string, Uint8Array>()
  record(preset, (key, start, end) => fields.set(key, bytes.subarray(start, end)))(reader)
  reader.finish()
  fields.set('version', encode('0.0.2'))
  const center = encode(0.5, { forceFloat32: true })
  fields.set('hlUpY', center)
  fields.set('hlDownY', center)
  const keys = Object.keys(face)
  const parts: Uint8Array[] = [Uint8Array.of(0xde, keys.length >>> 8, keys.length)]
  for (const key of keys) parts.push(encode(key), fields.get(key)!)
  const result = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    result.set(part, at)
    at += part.length
  }
  if (readFaceHead(result) !== head) throw new Error('Mismatched Maker face preset')
  return result
}
