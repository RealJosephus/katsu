import { choicePatches } from './patterns'
import { readCard } from '../formats/kk'
import { garmentPatternEdits } from '../formats/kk/garmentEdits'
import { readZipDirectory } from '../assets/zip'
import { readManifest } from '../assets/manifest'
import { sha256 } from '../io/digest'
import { readUnityDirectory } from '../assets/unity'
import { decodeUnityBlock } from '../assets/decoder'
import { inspectScene, readTracks, sceneChange, verifyScene } from './scene'
import { writeStudio } from '../formats/studio/extension'
import { cardKind } from '../formats/kk/png'
import { readMotion } from '../formats/vmd'
import { pmxAsset, nameEdits } from './pmx'
import { renameModel, verifyModel } from '../formats/pmx/names'
import { readVrma, writeVrma, verifyVrma } from '../formats/vrma'
import { parseGlb, record } from '../formats/glb'
import { inspectAvatar, renameAvatar, verifyAvatar } from '../formats/vrm'
import { readOutfit, renameOutfit, verifyOutfit } from '../formats/outfit'
import { blobSource, memorySource, span, smallFileLimit, type ByteSource } from '../io/source'
import {
  patch,
  snapshot,
  spliceFields,
  verifyPatch,
  type Snapshot,
  type Replacement,
} from '../io/patch'
import { checkedValue, type Asset, type Edit, type Value } from './workspace'
import { maxTimelineBytes, readTimeline, writeTimeline, verifyTimeline } from '../timeline'

function reader(source: Snapshot) {
  return blobSource(source.blob, source.token, source.version)
}

async function parse(
  source: ByteSource,
  signal?: AbortSignal,
): Promise<Omit<Asset, 'source' | 'name'>> {
  const header = await source.read(0, 4, signal)
  const magic = new DataView(header.buffer).getUint32(0)
  switch (magic) {
    case 0x504d5820:
      return pmxAsset(await source.read(0, source.size, signal))
    case 0x556e6974: {
      const bundle = await readUnityDirectory(source, decodeUnityBlock, signal)
      return {
        format: 'unity',
        version: 'UnityFS ' + bundle.format,
        fields: [],
        bundle,
        sections: [
          'Engine ' + bundle.engineVersion,
          'Files ' + bundle.files.length,
          'Blocks ' + bundle.blocks.length,
          bundle.tableAtEnd ? 'Directory at end' : 'Directory at start',
          'Logical size ' + bundle.logicalSize.toLocaleString('en-US') + ' B',
        ],
      }
    }
    case 0x504b0304:
    case 0x504b0506:
    case 0x504b0606: {
      const directory = await readZipDirectory(source, signal)
      let manifest
      let issue = ''
      try {
        manifest = await readManifest(source, directory, signal)
      } catch (error) {
        signal?.throwIfAborted()
        issue = 'Manifest unavailable · ' + (error instanceof Error ? error.message : String(error))
      }
      const names = new Set<string>()
      let blocked = 0
      const members = directory.entries.map(
        ({ name, method, size, packedSize, checksum, issue, directory, localOffset, record }) => {
          names.add(name)
          if (issue) blocked++
          return {
            name,
            method,
            size,
            packedSize,
            checksum,
            directory,
            localOffset,
            record,
            ...(issue && { issue }),
          }
        },
      )
      return {
        format: 'zip',
        version: directory.zip64 ? 'ZIP64' : 'ZIP',
        fields: [],
        members,
        ...(manifest && { manifest }),
        sections: [
          'Entries ' + members.length,
          'Repeated names ' + (members.length - names.size),
          'Blocked ' + blocked,
          ...(issue ? [issue] : []),
        ],
      }
    }
    case 0x566f6361: {
      const motion = await readMotion(source, signal)
      const sections = motion.sections.map((section) => section.name + ' ' + section.count)
      if (motion.tail.length) sections.push('Opaque tail ' + motion.tail.length + ' B')
      return { format: 'vmd', version: motion.version, fields: motion.fields, sections }
    }
    case 0x89504e47: {
      const kind = await cardKind(source, signal)
      if (kind === 'studio') return inspectScene(source, signal)
      if (kind === 'character') {
        const card = await readCard(source, signal)
        const sections = card.blocks.map((block) => block.name + ' ' + block.length + ' B')
        if (card.tail.length) sections.push('Preserved tail ' + card.tail.length + ' B')
        if (card.garmentPatternIssue) sections.push(card.garmentPatternIssue)
        if (card.skinDetailIssue) sections.push(card.skinDetailIssue)
        return {
          format: 'card',
          version: card.version,
          fields: [
            ...card.fields,
            ...card.scalars,
            ...(card.skinLine ? [card.skinLine] : []),
            ...card.skinDetails,
            ...card.pupils,
            ...card.foreground,
            ...card.expressions,
            ...card.patterns,
            ...card.tracking,
            ...card.bustStatus,
            ...card.skinColors,
            ...card.garmentColors,
            ...card.garmentPatterns,
          ],
          sections,
          ...(card.sex !== undefined && { makerSex: card.sex }),
          ...(card.coordinateType !== undefined && { coordinateType: card.coordinateType }),
          ...(card.eyesShaking !== undefined && { eyesShaking: card.eyesShaking }),
        }
      }
      const outfit = readOutfit(await source.read(0, source.size, signal))
      const sections = ['Clothing ' + outfit.clothes, 'Accessories ' + outfit.accessories]
      if (outfit.extension) sections.push('KKEx ' + outfit.extension.length + ' B')
      return {
        format: 'outfit',
        version: outfit.version + ' outfit',
        sections,
        fields: [{ id: 'name', label: 'Outfit name', value: outfit.name, offset: outfit.offset }],
      }
    }
    case 0x676c5446: {
      const glb = parseGlb(await source.read(0, source.size, signal))
      const extensions = record(glb.root.extensions, 'extensions')
      if (Object.hasOwn(extensions, 'VRMC_vrm') || Object.hasOwn(extensions, 'VRM')) {
        if (Object.hasOwn(extensions, 'VRMC_vrm_animation'))
          throw new Error('Ambiguous avatar and animation extensions')
        const { avatar, fields } = inspectAvatar(glb)
        return {
          format: 'vrm',
          version: 'VRM ' + avatar.specVersion,
          fields,
          avatar,
          sections: [
            'Scene ' + avatar.scene,
            'Nodes ' + avatar.nodes.size,
            'Humanoid bones ' + avatar.humanBones.size,
            'Source front ' + avatar.front,
            'Meters',
          ],
        }
      }
      const clip = readVrma(glb)
      return {
        format: 'vrma',
        version: 'VRMA ' + clip.version,
        fields: clip.fields,
        sections: ['Expression keys ' + clip.fields.length],
      }
    }
    default: {
      if ([0x3c, 0x20, 0x09, 0x0a, 0x0d].includes(header[0]!) || magic >>> 8 === 0xefbbbf) {
        if (source.size > maxTimelineBytes) throw new RangeError('Oversized Timeline XML')
        const doc = readTimeline(await source.read(0, source.size, signal))
        if (!doc.tracks.length) throw new Error('No Timeline tracks found in this XML file.')
        return { format: 'timeline', version: 'Timeline XML', ...readTracks(doc) }
      }
      throw new Error(
        'Unsupported signature at byte 0. Choose VMD, PMX, VRM, VRMA, Timeline XML, ZIP, UnityFS or a supported PNG.',
      )
    }
  }
}

export async function inspectFile(
  source: Snapshot,
  name: string,
  signal?: AbortSignal,
  includeInspection = false,
): Promise<Asset> {
  return inspectSource(source, name, reader(source), includeInspection, signal)
}

/** The member bytes are already available. Snapshot them before yielding control. */
export async function inspectMember(bytes: Uint8Array<ArrayBuffer>, name: string): Promise<Asset> {
  const source = snapshot(new Blob([bytes]))
  if (bytes.length > smallFileLimit) return inspectFile(source, name)
  return inspectSource(source, name, memorySource(bytes, source.token, source.version), true)
}

async function inspectSource(
  source: Snapshot,
  name: string,
  input: ByteSource,
  includeInspection: boolean,
  signal?: AbortSignal,
): Promise<Asset> {
  const asset = await parse(input, signal)
  let inspection
  if (includeInspection && source.size <= smallFileLimit) {
    const bytes = await input.read(0, source.size, signal)
    inspection = { range: span(input, 0, source.size), bytes, digest: await sha256(bytes) }
  }
  signal?.throwIfAborted()
  return { source, name, ...asset, ...(inspection && { inspection }) }
}

function resolveEdits(asset: Asset, edits: readonly Edit[]) {
  const fields = new Map(asset.fields.map((f) => [f.id, f]))
  const expected = new Map<string, Value>()
  for (const { field, value } of edits) {
    if (expected.has(field) || !fields.has(field))
      throw new Error('Unknown or duplicate field ' + field)
    expected.set(field, checkedValue(asset.format, value, fields.get(field)))
  }
  return expected
}

function fixedFields(asset: Asset, values: ReadonlyMap<string, Value>): Replacement[] {
  const patches: Replacement[] = []
  for (const field of asset.fields) {
    const value = values.get(field.id)
    if (typeof value !== 'number' || field.unit === 'scale' || field.encoding === 'garmentPattern')
      continue
    if (field.encoding === 'fixint') {
      patches.push(...choicePatches(asset.source, field, value))
      continue
    }
    if (asset.format === 'studio' && !field.encoding)
      throw new Error('Missing Studio encoding at ' + field.id)
    const data = new Uint8Array(field.encoding === 'bool' ? 1 : 4)
    const view = new DataView(data.buffer)
    if (asset.format === 'vmd' || field.encoding === 'u32le') view.setUint32(0, value, true)
    else if (field.encoding === 'bool') view.setUint8(0, 0xc2 + value)
    else view.setFloat32(0, value, field.encoding === 'f32le')
    patches.push({ at: span(asset.source, field.offset, data.length), data })
  }
  return patches
}

async function cardSplices(asset: Asset, values: ReadonlyMap<string, Value>, signal?: AbortSignal) {
  if (asset.format !== 'card' || !values.size) return
  const patterns = new Map<string, number>()
  for (const field of asset.fields) {
    if (field.encoding !== 'garmentPattern') continue
    const value = values.get(field.id)
    if (typeof value === 'number' && value !== field.value) patterns.set(field.id, value)
  }
  if (!patterns.size) return
  const edits = await garmentPatternEdits(reader(asset.source), patterns, signal)
  return [...edits, ...fixedFields(asset, values)]
}

function numbers(values: ReadonlyMap<string, Value>) {
  const numeric = new Map<string, number>()
  for (const [id, value] of values) {
    if (typeof value !== 'number') throw new Error('Expected a number at ' + id)
    numeric.set(id, value)
  }
  return numeric
}

function editedName(values: ReadonlyMap<string, Value>) {
  const name = values.get('name')
  if (typeof name !== 'string') throw new Error('Expected a name')
  return name
}

function needsRewrite(asset: Asset, edits: readonly Edit[]) {
  return (
    edits.length > 0 &&
    (asset.format === 'outfit' ||
      asset.format === 'vrma' ||
      asset.format === 'vrm' ||
      asset.format === 'pmx' ||
      asset.format === 'timeline')
  )
}

/** Reopen from the delivered bytes. Never use a preview or a writer's cached structure. */
export async function verifyCopy(
  asset: Asset,
  copy: Blob,
  edits: readonly Edit[],
  signal?: AbortSignal,
) {
  const values = resolveEdits(asset, edits)
  const after = await inspectFile(snapshot(copy), asset.name, signal)
  if (
    after.version !== asset.version ||
    after.format !== asset.format ||
    asset.fields.length !== after.fields.length
  )
    throw new Error('Saved structure does not match the source.')
  for (const [index, field] of asset.fields.entries()) {
    const result = after.fields[index]!
    const wanted = values.get(field.id) ?? field.value
    if (field.id !== result.id || !Object.is(wanted, result.value))
      throw new Error(
        'Mismatch at ' +
          field.id +
          ' (byte ' +
          result.offset +
          '). Expected ' +
          wanted +
          ', read ' +
          result.value,
      )
  }
  const { source } = asset
  const splices = await cardSplices(asset, values, signal)
  if (splices) {
    const expected = snapshot(spliceFields(source, splices))
    await verifyPatch(expected, copy, [], signal)
    return 'Size change ' + (copy.size - source.size) + ' B'
  }
  if (asset.format === 'studio' && edits.some((e) => e.field.startsWith('track/'))) {
    const body = snapshot(patch(source, fixedFields(asset, values)))
    await verifyScene(body, after.source, values, signal)
    return 'Size change ' + (copy.size - source.size) + ' B'
  }
  if (!needsRewrite(asset, edits)) {
    const count = await verifyPatch(source, copy, fixedFields(asset, values), signal)
    return count + ' changed bytes'
  }
  const before = await reader(source).read(0, source.size, signal)
  const staged = await reader(after.source).read(0, copy.size, signal)
  if (asset.format === 'vrma') verifyVrma(before, staged, numbers(values))
  else if (asset.format === 'vrm') verifyAvatar(before, staged, editedName(values))
  else if (asset.format === 'pmx') verifyModel(before, staged, nameEdits(values))
  else if (asset.format === 'timeline') verifyTimeline(before, staged, numbers(values))
  else verifyOutfit(before, staged, editedName(values))
  return 'Size change ' + (copy.size - source.size) + ' B'
}

export async function prepareCopy(
  source: Snapshot,
  requested: readonly Edit[],
  signal?: AbortSignal,
) {
  const edits = requested.map((edit) => ({ ...edit }))
  const asset = await inspectFile(source, '', signal)
  const values = resolveEdits(asset, edits)
  let copy: Blob
  const splices = await cardSplices(asset, values, signal)
  if (splices) {
    copy = spliceFields(source, splices)
  } else if (!needsRewrite(asset, edits)) {
    copy = patch(source, fixedFields(asset, values))
    if (asset.format === 'studio' && edits.some((e) => e.field.startsWith('track/'))) {
      const body = snapshot(copy)
      copy = await writeStudio(body, await sceneChange(body, values, signal), signal)
    }
  } else {
    const before = await reader(source).read(0, source.size, signal)
    const bytes =
      asset.format === 'vrma'
        ? writeVrma(before, numbers(values))
        : asset.format === 'vrm'
          ? renameAvatar(before, editedName(values))
          : asset.format === 'pmx'
            ? renameModel(before, nameEdits(values))
            : asset.format === 'timeline'
              ? writeTimeline(before, numbers(values))
              : renameOutfit(before, editedName(values))
    copy = new Blob([bytes], { type: source.blob.type })
  }
  const difference = await verifyCopy(asset, copy, edits, signal)
  signal?.throwIfAborted()
  return { copy, difference }
}
