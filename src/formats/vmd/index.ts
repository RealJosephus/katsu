import { byteLength, span, type ByteSource, type Span } from '../../io/source'

export interface CameraField {
  readonly id: string
  readonly label: string
  readonly offset: number
  readonly value: number
  readonly frame: number
  readonly projection: number
  readonly curve: readonly [number, number, number, number]
}

interface Section extends Span {
  readonly name: string
  readonly count: number
}

/** Read the directory without loading unrelated tracks into memory. */
export async function readMotion(source: ByteSource, signal?: AbortSignal) {
  let pos = 0
  let base = 0
  let cache = new DataView(new ArrayBuffer(0))
  const sections: Section[] = []
  const fields: CameraField[] = []
  async function peek(size: number) {
    span(source, pos, size)
    if (pos < base || pos + size > base + cache.byteLength) {
      const bytes = await source.read(pos, Math.min(source.size - pos, 128 * 1024), signal)
      cache = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      base = pos
    }
    return new DataView(cache.buffer, cache.byteOffset + pos - base, size)
  }
  function skip(length: number) {
    span(source, pos, length)
    pos += length
  }
  async function count() {
    const n = (await peek(4)).getUint32(0, true)
    skip(4)
    return n
  }
  const header = await peek(50)
  const signature = new TextDecoder('utf-8', { ignoreBOM: true })
    .decode(new Uint8Array(header.buffer, header.byteOffset, 30))
    .split('\0', 1)[0]
  if (signature !== 'Vocaloid Motion Data 0002') throw new Error('Expected VMD 0002 at byte 0')
  skip(50)
  async function fixed(name: string, stride: number, optional = false) {
    if (optional && pos === source.size) return
    const n = await count()
    const length = byteLength(n, stride)
    const section = { name, count: n, ...span(source, pos, length) }
    sections.push(section)
    if (name !== 'Camera') {
      skip(length)
      return
    }
    if (n > 250_000) throw new RangeError('Camera track exceeds the 250,000 key editing limit')
    for (let index = 0; index < n; index++) {
      const row = await peek(stride)
      const frame = row.getUint32(0, true)
      const projection = row.getUint8(60)
      const kind =
        projection === 0
          ? 'Perspective'
          : projection === 1
            ? 'Orthographic'
            : 'Projection ' + projection
      fields.push({
        id: 'camera/' + index + '/fov',
        label: 'Frame ' + frame + ' · ' + kind,
        frame,
        projection,
        value: row.getUint32(56, true),
        offset: pos + 56,
        curve: [row.getUint8(52), row.getUint8(53), row.getUint8(54), row.getUint8(55)],
      })
      skip(stride)
    }
  }
  await fixed('Bones', 111)
  await fixed('Morphs', 23)
  await fixed('Camera', 61, true)
  await fixed('Lights', 28, true)
  await fixed('Self-shadow', 9, true)
  if (pos < source.size) {
    const n = await count()
    const start = pos
    span(source, pos, byteLength(n, 9))
    if (n > 1_000_000) throw new RangeError('Too many display records at byte ' + pos)
    for (let index = 0; index < n; index++) {
      skip(5)
      skip(byteLength(await count(), 21))
    }
    sections.push({ name: 'Display / IK', count: n, ...span(source, start, pos - start) })
  }
  signal?.throwIfAborted()
  return { version: 'VMD 0002', fields, sections, tail: span(source, pos, source.size - pos) }
}

/** Keep the source order intact, including when a file contains unsorted camera keys. */
export function cameraSampler(keys: readonly CameraField[]) {
  const sorted = keys.toSorted((a, b) => a.frame - b.frame)
  let duplicate: number | undefined
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]!.frame === sorted[i - 1]!.frame) {
      duplicate = sorted[i]!.frame
      break
    }
  }
  return {
    start: sorted[0]?.frame ?? 0,
    end: sorted.at(-1)?.frame ?? 0,
    sample(frame: number, edits: ReadonlyMap<string, number>) {
      if (duplicate !== undefined) throw new Error('Ambiguous camera keys at frame ' + duplicate)
      let lo = 0,
        hi = sorted.length
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2)
        if (sorted[mid]!.frame <= frame) lo = mid + 1
        else hi = mid
      }
      return interpolate(sorted[lo - 1], sorted[lo], frame, edits)
    },
  }
}

/** Sample the incoming FOV curve at a source frame, including fractional frames. */
export function sampleFov(
  keys: readonly CameraField[],
  frame: number,
  edits: ReadonlyMap<string, number>,
) {
  return cameraSampler(keys).sample(frame, edits)
}

function interpolate(
  left: CameraField | undefined,
  right: CameraField | undefined,
  frame: number,
  edits: ReadonlyMap<string, number>,
) {
  if (!Number.isFinite(frame)) throw new RangeError('Expected a finite frame')
  if (!left && !right) throw new Error('No camera track')
  const value = (key: CameraField) => edits.get(key.id) ?? key.value
  if (!left) return value(right!)
  if (!right || left.frame === frame) return value(left)
  const t = (frame - left.frame) / (right.frame - left.frame)
  if (right.curve.some((c) => c > 127))
    throw new Error('Invalid camera curve at byte ' + (right.offset - 4))
  const [x1, x2, y1, y2] = right.curve
  const bezier = (a: number, b: number, u: number) =>
    (3 * u * (1 - u) * ((1 - u) * a + u * b)) / 127 + u * u * u
  if (x1 === y1 && x2 === y2) return value(left) + (value(right) - value(left)) * t
  let lo = 0,
    hi = 1
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) * 0.5
    if (bezier(x1, x2, mid) < t) lo = mid
    else hi = mid
  }
  return value(left) + (value(right) - value(left)) * bezier(y1, y2, (lo + hi) * 0.5)
}
