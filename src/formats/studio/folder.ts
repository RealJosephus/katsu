import type { StudioVector } from './index'

export interface StudioFolder {
  readonly key: number
  readonly name: string
  readonly position?: StudioVector
  readonly rotation?: StudioVector
  readonly scale?: StudioVector
  readonly visible?: boolean
}

export function stringBytes(value: string) {
  const bytes = new TextEncoder().encode(value)
  if (
    !bytes.length ||
    bytes.length > 1024 * 1024 ||
    new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) !== value
  )
    throw new Error('Expected a non-empty UTF-8 name up to 1 MiB')
  return bytes
}

export function rootFolder(folder: StudioFolder) {
  const {
    key,
    name,
    position = [0, 0, 0],
    rotation = [0, 0, 0],
    scale = [1, 1, 1],
    visible = true,
  } = folder
  if (!Number.isInteger(key) || key < 0 || key > 0x7fffffff)
    throw new Error('Invalid Studio folder key ' + key)
  if (typeof visible !== 'boolean') throw new Error('Invalid Studio folder visibility')
  const text = stringBytes(name)
  const prefix: number[] = []
  let length = text.length
  while (length >= 128) {
    prefix.push((length & 127) | 128)
    length >>>= 7
  }
  prefix.push(length)
  // Root key, folder type, object base, .NET string and an empty child list.
  const bytes = new Uint8Array(53 + prefix.length + text.length + 4)
  const view = new DataView(bytes.buffer)
  view.setInt32(0, key, true)
  view.setInt32(4, 3, true)
  view.setInt32(8, key, true)
  let offset = 12
  for (const vector of [position, rotation, scale]) {
    if (vector.length !== 3) throw new Error('Expected a Studio transform vector')
    for (const value of vector) {
      const stored = Math.fround(value)
      if (!Number.isFinite(value) || !Number.isFinite(stored) || (value !== 0 && stored === 0))
        throw new Error('Invalid Studio transform component')
      view.setFloat32(offset, stored, true)
      offset += 4
    }
  }
  bytes[52] = Number(visible)
  bytes.set(prefix, 53)
  bytes.set(text, 53 + prefix.length)
  return bytes
}
