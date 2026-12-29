import { readCard } from '../formats/kk'
import { readStudio } from '../formats/studio'
import { cardKind } from '../formats/kk/png'
import { readMotion } from '../formats/vmd'
import { readVrma, writeVrma, verifyVrma } from '../formats/vrma'
import { readOutfit, renameOutfit, verifyOutfit } from '../formats/outfit'
import { blobSource, span, type ByteSource } from '../io/source'
import { patch, snapshot, verifyPatch, type Snapshot, type Replacement } from '../io/patch'
import { checkedValue, type Asset, type Edit, type Value } from './workspace'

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
    case 0x566f6361: {
      const motion = await readMotion(source, signal)
      const sections = motion.sections.map((section) => section.name + ' ' + section.count)
      if (motion.tail.length) sections.push('Opaque tail ' + motion.tail.length + ' B')
      return { format: 'vmd', version: motion.version, fields: motion.fields, sections }
    }
    case 0x89504e47: {
      const kind = await cardKind(source, signal)
      if (kind === 'studio') {
        const scene = await readStudio(source, signal)
        const sections = [
          'Objects ' + scene.objectCount,
          'Characters ' + scene.characterCount,
          'Separate extensions ' + scene.sidecars.length,
        ]
        return {
          format: 'studio',
          version: 'Studio ' + scene.version,
          fields: scene.fields,
          sections,
        }
      }
      if (kind === 'character') {
        const card = await readCard(source, signal)
        const sections = card.blocks.map((block) => block.name + ' ' + block.length + ' B')
        if (card.tail.length) sections.push('Preserved tail ' + card.tail.length + ' B')
        return { format: 'card', version: card.version, fields: card.fields, sections }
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
      const clip = readVrma(await source.read(0, source.size, signal))
      return {
        format: 'vrma',
        version: 'VRMA ' + clip.version,
        fields: clip.fields,
        sections: ['Expression keys ' + clip.fields.length],
      }
    }
    default:
      throw new Error('Unsupported signature at byte 0. Choose a VMD, VRMA or KK card.')
  }
}

export async function inspectFile(
  source: Snapshot,
  name: string,
  signal?: AbortSignal,
): Promise<Asset> {
  const asset = await parse(reader(source), signal)
  signal?.throwIfAborted()
  return { source, name, ...asset }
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
    if (typeof value !== 'number') continue
    if (asset.format === 'studio' && !field.encoding)
      throw new Error('Missing Studio encoding at ' + field.id)
    const data = new Uint8Array(field.encoding === 'bool' ? 1 : 4)
    const view = new DataView(data.buffer)
    if (asset.format === 'vmd') view.setUint32(0, value, true)
    else if (field.encoding === 'bool') view.setUint8(0, 0xc2 + value)
    else view.setFloat32(0, value, field.encoding === 'f32le')
    patches.push({ at: span(asset.source, field.offset, data.length), data })
  }
  return patches
}

function weights(values: ReadonlyMap<string, Value>) {
  const numeric = new Map<string, number>()
  for (const [id, value] of values) {
    if (typeof value !== 'number') throw new Error('Expected a weight at ' + id)
    numeric.set(id, value)
  }
  return numeric
}

function outfitName(values: ReadonlyMap<string, Value>) {
  const name = values.get('name')
  if (typeof name !== 'string') throw new Error('Expected an outfit name')
  return name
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
  if (!edits.length || (asset.format !== 'outfit' && asset.format !== 'vrma')) {
    const count = await verifyPatch(source, copy, fixedFields(asset, values), signal)
    return count + ' changed bytes'
  }
  const before = await reader(source).read(0, source.size, signal)
  const staged = await reader(after.source).read(0, copy.size, signal)
  if (asset.format === 'vrma') verifyVrma(before, staged, weights(values))
  else verifyOutfit(before, staged, outfitName(values))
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
  if (!edits.length || (asset.format !== 'outfit' && asset.format !== 'vrma')) {
    copy = patch(source, fixedFields(asset, values))
  } else {
    const before = await reader(source).read(0, source.size, signal)
    const bytes =
      asset.format === 'vrma'
        ? writeVrma(before, weights(values))
        : renameOutfit(before, outfitName(values))
    copy = new Blob([bytes], { type: source.blob.type })
  }
  const difference = await verifyCopy(asset, copy, edits, signal)
  signal?.throwIfAborted()
  return { copy, difference }
}
