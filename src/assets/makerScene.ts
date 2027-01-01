import type { ByteSource } from '../io/source'
import { readSerializedFile } from './serialized'

export async function openMakerScene(source: ByteSource, signal?: AbortSignal) {
  if (source.size > 16 * 1024 * 1024) throw new RangeError('Oversized Maker scene')
  const file = await readSerializedFile(source, signal)
  if (
    file.unityVersion !== '5.6.2f1' ||
    file.hasTypeTree ||
    !file.littleEndian ||
    file.targetPlatform !== 19
  )
    throw new Error('Unsupported Maker scene layout')
  return file
}

/** Flat lighting uses the sky RGB directly. The serialized probe can
 * contain unused, non-finite coefficients even in a valid scene. */
export async function readMakerAmbient(source: ByteSource, signal?: AbortSignal) {
  const file = await openMakerScene(source, signal)
  const settings = Array.from(file.objects.values()).filter((row) => row.classId === 104)
  const record = settings[0]
  const type = record && file.types[record.typeIndex]
  if (
    !record ||
    settings.length !== 1 ||
    type?.typeHash !== '00ad972a9b8de1baeacb62e297cbb968' ||
    type.stripped ||
    record.range.length !== 332
  )
    throw new Error('Missing or incompatible Maker render settings')
  const bytes = await source.read(record.range.offset, record.range.length, signal)
  signal?.throwIfAborted()
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (data.getInt32(88, true) !== 3) throw new Error('Expected flat Maker ambient lighting')
  const channel = (offset: number) => {
    const value = data.getFloat32(offset, true)
    if (!Number.isFinite(value) || value < 0) throw new Error('Invalid Maker ambient color')
    return value
  }
  return [channel(36), channel(40), channel(44)] as const
}
