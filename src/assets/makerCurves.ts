import type { ByteSource } from '../io/source'
import { readMakerScripts } from './makerScripts'
import type { UnityDecoder } from './unity'

const utf8 = new TextDecoder('utf-8', { fatal: true })
export type ShapePart = 'body' | 'head'
export interface ShapeBinding {
  readonly control: number
  readonly name: string
  readonly axes: readonly number[]
  readonly keys: Float32Array
}
export interface ShapeTable {
  readonly tracks: ReadonlyMap<string, Float32Array>
  readonly bindings: readonly ShapeBinding[]
}
export type MakerCurves = Readonly<Record<ShapePart, ShapeTable>>

/** Track positions are explicit in this binary TextAsset. Keep all nine
 * components together so each source key is decoded exactly once. */
export function readShapeTable(part: ShapePart, data: Uint8Array, mask: Uint8Array): ShapeTable {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let pos = 0
  function uint() {
    if (pos + 4 > view.byteLength) throw new Error('Truncated Maker curve')
    pos += 4
    return view.getUint32(pos - 4, true)
  }
  const count = uint()
  if (!count || count > 4096 || mask.length > 1024 * 1024)
    throw new RangeError('Invalid Maker table size')
  const tracks = new Map<string, Float32Array>()
  for (let i = 0; i < count; i++) {
    const length = data[pos++]
    if (!length || length >= 128 || length > data.length - pos)
      throw new Error('Invalid Maker track length')
    const name = utf8.decode(data.subarray(pos, pos + length))
    pos += length
    if (!name || name.includes('\0') || tracks.has(name))
      throw new Error('Invalid or duplicate Maker track')
    if (uint() !== 25) throw new Error('Expected 25 Maker keys')
    const keys = new Float32Array(25 * 9)
    for (let k = 0; k < 25; k++) {
      if (uint() !== k) throw new Error('Out-of-order Maker key')
      for (let j = 0; j < 9; j++) {
        if (pos + 4 > data.length) throw new Error('Truncated Maker key')
        const v = view.getFloat32(pos, true)
        if (!Number.isFinite(v)) throw new Error('Non-finite Maker key')
        keys[9 * k + j] = v
        pos += 4
      }
    }
    tracks.set(name, keys)
  }
  if (pos !== data.length) throw new Error('Trailing Maker track data')
  const bindings: ShapeBinding[] = []
  const seen = new Set<string>()
  for (const line of utf8.decode(mask).split(/\r?\n/)) {
    if (!line.trim()) continue
    const [index, name, ...columns] = line.split('\t')
    const keys = name && tracks.get(name)
    if (
      !name ||
      !keys ||
      !index ||
      !/^(0|[1-9]\d?)$/.test(index) ||
      Number(index) >= (part === 'body' ? 44 : 52)
    )
      throw new Error('Unknown Maker control or track')
    if (columns.length !== 9 || columns.some((value) => value !== '0' && value !== '1'))
      throw new Error('Invalid Maker axis mask')
    const axes = columns.flatMap((bit, i) => (bit === '1' ? [i] : []))
    const pair = index + '\0' + name
    if (seen.has(pair) || !axes.length || bindings.length >= 8192)
      throw new Error('Duplicate or empty Maker binding')
    seen.add(pair)
    bindings.push({ control: Number(index) + (part === 'head' ? 44 : 0), name, axes, keys })
  }
  if (!bindings.length) throw new Error('Missing Maker bindings')
  return { tracks, bindings }
}

/** A different head can carry additional unbound tracks. Keep those tracks
 * intact without changing the controls or the axes addressed by the mask. */
export function readMakerShapeProfile(
  part: ShapePart,
  keys: Uint8Array,
  mask: Uint8Array,
  headTracks: 89 | 94 | 95 = 89,
) {
  const t = readShapeTable(part, keys, mask)
  const channels = new Set(t.bindings.flatMap((b) => b.axes.map((axis) => b.name + '\0' + axis)))
  const sizes = [
    new Set(t.bindings.map((b) => b.control)).size,
    t.bindings.length,
    t.tracks.size,
    new Set(t.bindings.map((b) => b.name)).size,
    channels.size,
  ]
  const profile = part === 'body' ? [44, 157, 119, 111, 398] : [52, 89, headTracks, 59, 113]
  if (!sizes.every((n, i) => n === profile[i]))
    throw new Error('Unsupported Maker ' + part + ' curve layout: ' + sizes.join('/'))
  return t
}

export async function readMakerCurves(
  masks: ByteSource,
  base: ByteSource,
  head: ByteSource,
  decode: UnityDecoder,
  signal?: AbortSignal,
): Promise<MakerCurves> {
  const axes = await readMakerScripts(masks, ['cf_custombody', 'cf_customhead'], decode, signal)
  const bodyKeys = await readMakerScripts(base, ['cf_anmShapeBody'], decode, signal)
  const headKeys = await readMakerScripts(head, ['cf_anmShapeHead_00'], decode, signal)
  return {
    body: readMakerShapeProfile(
      'body',
      bodyKeys.get('cf_anmShapeBody')!,
      axes.get('cf_custombody')!,
    ),
    head: readMakerShapeProfile(
      'head',
      headKeys.get('cf_anmShapeHead_00')!,
      axes.get('cf_customhead')!,
    ),
  }
}
