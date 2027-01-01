import { readMakerScripts } from '../assets/makerScripts'
import type { UnityDecoder } from '../assets/unity'
import { cardResolvers, readCardEnvelope, trailingExtension } from '../formats/kk'
import { littleEndian, resizeCardBlock } from '../formats/kk/blockEdits'
import {
  facePresetList,
  readFaceHead,
  readFacePresetList,
  upgradeFacePreset,
} from '../formats/kk/facePreset'
import { pngEnd } from '../formats/kk/png'
import { snapshot, spliceFields, type Snapshot } from '../io/patch'
import { blobSource, span, subspan, type ByteSource } from '../io/source'
import { inspectFile } from './files'
import { makerFields } from './maker'

async function locate(source: Snapshot, signal?: AbortSignal) {
  const input = blobSource(source.blob, source.token, source.version)
  const envelope = await readCardEnvelope(input, await pngEnd(input, signal), signal)
  const { edition, blocks, data } = envelope
  const block = blocks.find((b) => b.name === 'Custom')!
  if ((edition !== 'KK' && edition !== 'KK SP') || block.formatVersion !== '0.0.0')
    throw new Error('Unsupported Maker face reset')
  const end = data.offset + data.length
  const tail = await trailingExtension(input, span(input, end, input.size - end), signal)
  const plugins = await cardResolvers(input, blocks, tail, signal)
  // Outfit references live outside Custom. Do not retain potentially stale
  // face overrides for a built-in ID with the same numeric value.
  for (const plugin of plugins)
    if (plugin.references.some((ref) => !/^outfit[0-6]\./.test(ref.property)))
      throw new Error('Unresolved character references in Maker face reset')
  const size = subspan(block, 0, 4)
  const bytes = await input.read(size.offset, size.length, signal)
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true)
  if (length > 4 * 1024 * 1024) throw new RangeError('Oversized Maker face')
  const at = subspan(block, 4, length)
  const face = await input.read(at.offset, at.length, signal)
  return { input, envelope, block, at, size, face, head: readFaceHead(face) }
}

/** Reset from the current head, independently of the sex-specific slider
 * defaults. A new snapshot is necessary even when only field offsets move. */
export async function resetMakerFace(
  source: Snapshot,
  name: string,
  list: ByteSource,
  archive: ByteSource,
  decode: UnityDecoder,
  signal?: AbortSignal,
) {
  const original = await inspectFile(source, name, signal)
  makerFields(original)
  const { input, envelope, block, at, size, face, head } = await locate(source, signal)
  const resetFields = original.fields
    .filter((f) => f.offset >= at.offset && f.offset < at.offset + at.length)
    .map((f) => f.id)
  const records = await readMakerScripts(list, [facePresetList], decode, signal)
  const script = readFacePresetList(records.get(facePresetList)!).get(head)
  if (!script) throw new Error('No Maker face preset for head ' + head)
  const scripts = await readMakerScripts(archive, [script], decode, signal)
  const next = upgradeFacePreset(scripts.get(script)!, head)
  const same = (bytes: Uint8Array) =>
    bytes.length === next.length && next.every((value, i) => value === bytes[i])
  if (same(face)) return { head, resetFields, asset: original, changed: false }
  const delta = next.length - at.length
  const edits = resizeCardBlock(input, envelope, block, delta)
  if (delta) edits.push({ at: size, data: littleEndian(next.length, 4) })
  edits.push({ at, data: next })
  const copy = snapshot(spliceFields(source, edits))
  const asset = await inspectFile(copy, name, signal)
  if (
    asset.version !== original.version ||
    asset.makerSex !== original.makerSex ||
    !same((await locate(copy, signal)).face)
  )
    throw new Error('Maker face reset verification failed')
  return { head, resetFields, asset, changed: true }
}
