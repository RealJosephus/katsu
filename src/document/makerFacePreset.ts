import { readMakerScripts } from '../assets/makerScripts'
import type { UnityDecoder } from '../assets/unity'
import { cardResolvers, readCardEnvelope, trailingExtension } from '../formats/kk'
import { littleEndian, resizeCardBlock } from '../formats/kk/blockEdits'
import {
  changeFaceHead,
  facePresetList,
  readFaceAppearance,
  readFacePresetList,
  upgradeFacePreset,
} from '../formats/kk/facePreset'
import { pngEnd } from '../formats/kk/png'
import { readWardrobe } from '../formats/kk/wardrobe'
import { snapshot, spliceFields, type Snapshot } from '../io/patch'
import { blobSource, span, subspan, type ByteSource } from '../io/source'
import { inspectFile } from './files'
import { makerFields } from './maker'

async function locate(
  source: Snapshot,
  signal: AbortSignal | undefined,
  operation: 'reset' | 'head' | 'features' | 'makeup',
) {
  const input = blobSource(source.blob, source.token, source.version)
  const envelope = await readCardEnvelope(input, await pngEnd(input, signal), signal)
  const { edition, blocks, data } = envelope
  const block = blocks.find((b) => b.name === 'Custom')!
  if ((edition !== 'KK' && edition !== 'KK SP') || block.formatVersion !== '0.0.0')
    throw new Error('Unsupported Maker face edit')
  const end = data.offset + data.length
  const tail = await trailingExtension(input, span(input, end, input.size - end), signal)
  const plugins = await cardResolvers(input, blocks, tail, signal)
  // Outfit references live outside Custom. Do not retain potentially stale
  // face overrides for a built-in ID with the same numeric value.
  for (const plugin of plugins) {
    for (const { property, category } of plugin.references) {
      if (category === 100 || /(^|\.)headId$/.test(property))
        throw new Error('Unresolved head references in Maker face edit')
      if (
        operation === 'features' &&
        ((category !== undefined && category >= 406 && category <= 414) ||
          /(^|\.)(eyebrowId|whiteId|Pupil(Gradient)?[12]|hlUpId|hlDownId|noseId|eyelineUpId|eyelineDownId)$/.test(
            property,
          ))
      )
        throw new Error('Unresolved Maker face layer references')
      if (/^outfit[0-6]\./.test(property)) continue
      if (operation === 'reset' || !category)
        throw new Error('Unresolved character references in Maker face edit')
    }
  }
  const size = subspan(block, 0, 4)
  const bytes = await input.read(size.offset, size.length, signal)
  const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true)
  if (length > 4 * 1024 * 1024) throw new RangeError('Oversized Maker face')
  const at = subspan(block, 4, length)
  const face = await input.read(at.offset, at.length, signal)
  const appearance = readFaceAppearance(face)
  return {
    input,
    envelope,
    block,
    at,
    size,
    face,
    head: appearance.features.headId,
    plugins,
    ...appearance,
  }
}

export async function readMakerFaceFeatures(source: Snapshot, signal?: AbortSignal) {
  const { features } = await locate(source, signal, 'features')
  signal?.throwIfAborted()
  return features
}

/** Coordinate overrides affect makeup only. The mole and lip line always
 * come from the same staged face as the selected head. */
export async function readMakerFaceMakeup(source: Snapshot, signal?: AbortSignal) {
  const { input, plugins, head, baseMakeup, lipGlossPower, markings } = await locate(
    source,
    signal,
    'makeup',
  )
  const wardrobe = await readWardrobe(input, 'card', signal)
  if (wardrobe.format !== 'card') throw new Error('Expected a Maker character wardrobe')
  const coordinate = wardrobe.status.coordinateType
  const { enableMakeup, makeup } = wardrobe.outfits[coordinate]!
  for (const { references } of plugins) {
    for (const { category, property } of references) {
      const owner = /^outfit([0-6])\./.exec(property)
      if (owner && (!enableMakeup || Number(owner[1]) !== coordinate)) continue
      if (category === 404 || category === 415 || /(^|\.)(lipLineId|moleId)$/.test(property))
        throw new Error('Unresolved Maker face marking references')
      if (!owner && enableMakeup) continue
      // Body and face paints share the same short property names.
      if (
        (category !== undefined && ((category >= 401 && category <= 403) || category === 405)) ||
        /(^|\.)(eyeshadowId|cheekId|lipId)$/.test(property) ||
        (/(^|\.)PaintID[12]$/.test(property) && !/(^|\.)ChaFileBody\./.test(property))
      )
        throw new Error('Unresolved Maker makeup references')
    }
  }
  signal?.throwIfAborted()
  const selected = enableMakeup ? makeup : baseMakeup
  return {
    headId: head,
    coordinate,
    override: enableMakeup,
    lipGlossPower,
    ...markings,
    eyeshadowId: selected.eyeshadowId,
    eyeshadowColor: selected.eyeshadowColor,
    cheekId: selected.cheekId,
    cheekColor: selected.cheekColor,
    lipId: selected.lipId,
    lipColor: selected.lipColor,
    paintId: selected.paintId,
    paintColor: selected.paintColor,
    paintLayout: selected.paintLayout,
  }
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
  const location = await locate(source, signal, 'reset')
  const { at, head } = location
  const resetFields = original.fields
    .filter((f) => f.offset >= at.offset && f.offset < at.offset + at.length)
    .map((f) => f.id)
  const records = await readMakerScripts(list, [facePresetList], decode, signal)
  const script = readFacePresetList(records.get(facePresetList)!).get(head)
  if (!script) throw new Error('No Maker face preset for head ' + head)
  const scripts = await readMakerScripts(archive, [script], decode, signal)
  const next = upgradeFacePreset(scripts.get(script)!, head)
  const asset = await replaceFace(original, location, next, 'reset', signal)
  return { head, resetFields, asset, changed: asset !== original }
}

export async function changeMakerHead(
  source: Snapshot,
  name: string,
  head: number,
  signal?: AbortSignal,
) {
  const original = await inspectFile(source, name, signal)
  makerFields(original)
  const location = await locate(source, signal, 'head')
  const next = changeFaceHead(location.face, head)
  const asset = await replaceFace(original, location, next, 'head', signal)
  return { head, previous: location.head, asset, changed: asset !== original }
}

async function replaceFace(
  original: Awaited<ReturnType<typeof inspectFile>>,
  { input, envelope, block, at, size, face }: Awaited<ReturnType<typeof locate>>,
  next: Uint8Array<ArrayBuffer>,
  operation: 'head' | 'reset',
  signal?: AbortSignal,
) {
  const same = (bytes: Uint8Array) =>
    bytes.length === next.length && next.every((value, i) => value === bytes[i])
  if (same(face)) return original
  const delta = next.length - at.length
  const edits = resizeCardBlock(input, envelope, block, delta)
  if (delta) edits.push({ at: size, data: littleEndian(next.length, 4) })
  edits.push({ at, data: next })
  const copy = snapshot(spliceFields(original.source, edits))
  const asset = await inspectFile(copy, original.name, signal)
  if (
    asset.version !== original.version ||
    asset.makerSex !== original.makerSex ||
    !same((await locate(copy, signal, operation)).face)
  )
    throw new Error('Maker face edit verification failed')
  return asset
}
