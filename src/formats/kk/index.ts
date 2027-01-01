import { assertOrigin, span, subspan, type ByteSource, type Span } from '../../io/source'
import { bodyLabels, faceLabels, pupilKeys, pupilLabels, type PupilKey } from './labels'
import { browPatterns, eyePatterns, mouthPatterns, tongueState } from './patterns'
import { skinColorFields } from './skinColors'
import { skinDetailIds, stockSkinDetail, type SkinPart } from './skinDetails'
import {
  excludeModPatterns,
  garmentControls,
  type GarmentControls,
  type GarmentPatternField,
} from './garmentColors'
import { PackedReader } from './pack'
import { bustStatusFields } from './bustStatus'
import { trackingFields, type LookField } from './tracking'
import { editions, pngEnd } from './png'
import { readCharacterResolver, type CharacterResolver } from './resolver'

interface CardBlock extends Span {
  readonly name: string
  readonly formatVersion: string
  readonly positionField: Span
  readonly sizeField: Span
}

interface ShapeField {
  readonly id: string
  readonly label: string
  readonly value: number
  readonly offset: number
}

interface ExpressionField extends ShapeField {
  readonly unit: 'weight' | 'flag'
  readonly encoding: 'f32be' | 'bool'
}

interface ChoiceField extends ShapeField {
  readonly encoding: 'fixint'
  readonly choices: readonly string[]
}

interface PatternField extends ChoiceField {
  readonly tongueOffset?: number
}

export interface CharacterCard {
  readonly version: string
  readonly sex?: 0 | 1
  readonly blocks: readonly CardBlock[]
  readonly tail: Span
  readonly fields: readonly ShapeField[]
  readonly scalars: readonly ShapeField[]
  readonly skinLine?: ShapeField & { readonly encoding: 'bool'; readonly unit: 'flag' }
  readonly skinColors: readonly ShapeField[]
  readonly skinDetails: readonly ChoiceField[]
  readonly skinDetailIssue?: string
  readonly garmentColors: readonly ShapeField[]
  readonly garmentPatterns: readonly GarmentPatternField[]
  readonly garmentPatternIssue?: string
  readonly coordinateType?: number
  readonly pupils: readonly ShapeField[]
  readonly eyesShaking?: boolean
  readonly eyesShakingOffset?: number
  readonly foreground: readonly ChoiceField[]
  readonly expressions: readonly ExpressionField[]
  readonly bustStatus: readonly ExpressionField[]
  readonly patterns: readonly PatternField[]
  readonly tracking: readonly LookField[]
}

/** Only expose the complete set of fixed-width controls. Preserve other
 * Status layouts and nonstandard numeric encodings as opaque card data. */
const opaqueStatus = { expressions: [], patterns: [], tracking: [], bustStatus: [] } as const

async function statusFields(
  source: ByteSource,
  block: CardBlock,
  signal?: AbortSignal,
): Promise<
  Pick<
    CharacterCard,
    | 'expressions'
    | 'patterns'
    | 'tracking'
    | 'eyesShaking'
    | 'eyesShakingOffset'
    | 'coordinateType'
    | 'bustStatus'
  >
> {
  if (block.formatVersion !== '0.0.0' || block.length > 1024 * 1024) return opaqueStatus
  const bytes = await source.read(block.offset, block.length, signal)
  const reader = new PackedReader(bytes, block.offset)
  const fields: ExpressionField[] = []
  const patterns: PatternField[] = []
  const tracking = trackingFields()
  const bustStatus = bustStatusFields(bytes, block.offset)
  let shake: { eyesShaking: boolean; eyesShakingOffset: number } | undefined
  let eye: PatternField | undefined
  let mouth: PatternField | undefined
  let tongue: { value: number; offset: number } | undefined
  let coordinateType: number | undefined
  let version = ''
  reader.map((key) => {
    if (key === 'version') {
      version = reader.string()
      return
    }
    const offset = reader.offset
    const tag = reader.peekTag()
    if (key === 'coordinateType' && tag < 7) {
      coordinateType = reader.natural()
    } else if (key === 'eyebrowPtn' && tag < browPatterns.length) {
      patterns.push({
        id: 'status.eyebrowPtn',
        label: 'Eyebrow pattern',
        value: reader.natural(),
        offset,
        encoding: 'fixint',
        choices: browPatterns,
      })
    } else if (key === 'eyesPtn' && tag < eyePatterns.length) {
      eye = {
        id: 'status.eyesPtn',
        label: 'Eye pattern',
        value: reader.natural(),
        offset,
        encoding: 'fixint',
        choices: eyePatterns,
      }
    } else if (key === 'mouthPtn' && tag < mouthPatterns.length) {
      mouth = {
        id: 'status.mouthPtn',
        label: 'Mouth pattern',
        value: reader.natural(),
        offset,
        encoding: 'fixint',
        choices: mouthPatterns,
      }
    } else if (key === 'tongueState' && (tag === 0 || tag === 1)) {
      tongue = { value: reader.natural(), offset }
    } else if (key === 'eyesYure' && (tag === 0xc2 || tag === 0xc3)) {
      shake = { eyesShaking: reader.boolean(), eyesShakingOffset: offset }
    } else if (key === 'eyesBlink' && (tag === 0xc2 || tag === 0xc3)) {
      fields.push({
        id: 'status.eyesBlink',
        label: 'Blinking',
        value: Number(reader.boolean()),
        offset,
        encoding: 'bool',
        unit: 'flag',
      })
    } else if ((key === 'eyesOpenMax' || key === 'mouthOpenMax') && tag === 0xca) {
      const value = reader.float()
      if (value >= 0 && value <= 1)
        fields.push({
          id: 'status.' + key,
          label: key === 'eyesOpenMax' ? 'Eye openness' : 'Mouth openness',
          value,
          offset: offset + 1,
          encoding: 'f32be',
          unit: 'weight',
        })
    } else if (!tracking.read(key, reader) && !bustStatus.read(key, reader)) reader.skip()
  })
  reader.finish()
  if (version !== block.formatVersion) return opaqueStatus
  // Bind the eye selection only with its validated openness and blink controls.
  if (eye && fields.length === 3) patterns.push(eye)
  // Keep independent or nonstandard tongue states opaque. A Maker mouth
  // selection must update both bytes, even if they are far apart in the map.
  if (mouth && tongue && tongue.value === tongueState(mouth.value))
    patterns.push({ ...mouth, tongueOffset: tongue.offset })
  return {
    expressions: fields.length === 3 ? fields : [],
    patterns,
    tracking: tracking.finish(),
    bustStatus: bustStatus.finish(),
    ...(coordinateType !== undefined && { coordinateType }),
    ...shake,
  }
}

/** Only the verified Parameter schema can choose a Maker default profile.
 * Other editions retain their opaque block and can still be edited. */
async function makerSex(source: ByteSource, block: CardBlock, signal?: AbortSignal) {
  if (block.formatVersion !== '0.0.5' || block.length > 1024 * 1024) return
  const reader = new PackedReader(
    await source.read(block.offset, block.length, signal),
    block.offset,
  )
  let version = ''
  let sex: number | undefined
  reader.map((key) => {
    if (key === 'sex') sex = reader.natural()
    else if (key === 'version') version = reader.string()
    else reader.skip()
  })
  reader.finish()
  if (version === block.formatVersion && (sex === 0 || sex === 1)) return sex
}

function check(value: unknown, offset: number, reason: string): asserts value {
  if (!value) throw new Error('Card at byte ' + offset + ': ' + reason)
}

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
}

function readEntry(reader: PackedReader, data: Span): CardBlock {
  let name = ''
  let formatVersion = ''
  function extent() {
    const offset = reader.offset
    const value = reader.natural()
    return { value, at: span(data, offset, reader.offset - offset) }
  }
  let position: ReturnType<typeof extent> | undefined
  let length: ReturnType<typeof extent> | undefined
  reader.map((key) => {
    if (key === 'name') name = reader.string()
    else if (key === 'version') formatVersion = reader.string()
    else if (key === 'pos') position = extent()
    else if (key === 'size') length = extent()
    else reader.skip()
  })
  check(name && formatVersion && position && length, reader.offset, 'Incomplete block entry')
  return {
    name,
    formatVersion,
    positionField: position.at,
    sizeField: length.at,
    ...subspan(data, position.value, length.value),
  }
}

function directory(bytes: Uint8Array, offset: number, data: Span) {
  const reader = new PackedReader(bytes, offset)
  const blocks: CardBlock[] = []
  const names = new Set<string>()
  reader.map((key) => {
    if (key !== 'lstInfo') return reader.skip()
    const count = reader.array()
    check(count <= 4096, reader.offset, 'Too many blocks')
    for (let i = 0; i < count; i++) {
      const block = readEntry(reader, data)
      check(!names.has(block.name), reader.offset, 'Duplicate block')
      names.add(block.name)
      blocks.push(block)
    }
  })
  reader.finish()

  // The directory order may differ from the physical order.
  let end = data.offset
  for (const block of blocks.filter((entry) => entry.length).sort((a, b) => a.offset - b.offset)) {
    check(block.offset >= end, block.offset, 'Overlapping blocks')
    end = block.offset + block.length
  }
  for (const name of ['Custom', 'Coordinate', 'Parameter', 'Status']) {
    check(
      blocks.some((entry) => entry.name === name && entry.length),
      offset,
      'Missing block ' + name,
    )
  }
  return blocks
}

const scalarLabels = new Map([
  ['body.bustSoftness', 'Bust softness'],
  ['body.bustWeight', 'Bust weight'],
  ['body.areolaSize', 'Areola size'],
  ['face.cheekGlossPower', 'Cheek gloss'],
  ['face.detailPower', 'Face detail'],
  ['body.detailPower', 'Body detail'],
  ['body.skinGlossPower', 'Skin gloss'],
])

const foregroundChoices = ['Use configuration', 'Off', 'On'] as const

function shapeFields(
  reader: PackedReader,
  part: 'Face' | 'Body',
  scalars: ShapeField[],
  colors?: ReturnType<typeof skinColorFields>,
) {
  const labels = part === 'Body' ? bodyLabels : faceLabels
  const prefix = part === 'Body' ? 'b' : 'f'
  const fields: ShapeField[] = []
  const foreground: ChoiceField[] = []
  const region: SkinPart = part === 'Face' ? 'face' : 'body'
  const options = skinDetailIds[region]
  let detail: ChoiceField | undefined
  let skinLine: CharacterCard['skinLine']
  const pupils = new Map<string, ShapeField>()
  let version = ''
  reader.map((key) => {
    if (key === 'version') version = reader.string()
    else if (key === 'shapeValue' + part) {
      check(reader.array() === labels.length, reader.offset, 'Invalid ' + part + ' shape count')
      for (const [i, label] of labels.entries()) {
        const value = reader.float()
        fields.push({ id: prefix + i, label, value, offset: reader.offset - 4 })
      }
    } else if (key === 'detailId' && reader.peekTag() < options.length) {
      detail = {
        id: region + '.detailId',
        label: part + ' detail type',
        offset: reader.offset,
        value: reader.natural(),
        encoding: 'fixint',
        choices: options.map((id) => part + ' detail ' + id),
      }
    } else if (
      part === 'Face' &&
      (key === 'foregroundEyes' || key === 'foregroundEyebrow') &&
      reader.peekTag() < foregroundChoices.length
    ) {
      foreground.push({
        id: 'face.' + key,
        label: key === 'foregroundEyes' ? 'Foreground eyes' : 'Foreground eyebrows',
        offset: reader.offset,
        value: reader.natural(),
        encoding: 'fixint',
        choices: foregroundChoices,
      })
    } else if (
      part === 'Body' &&
      key === 'drawAddLine' &&
      (reader.peekTag() === 0xc2 || reader.peekTag() === 0xc3)
    ) {
      skinLine = {
        id: 'body.drawAddLine',
        label: 'Skin lines',
        offset: reader.offset,
        value: Number(reader.boolean()),
        encoding: 'bool',
        unit: 'flag',
      }
    } else {
      if (colors?.read(key, reader)) return
      const id = part.toLowerCase() + '.' + key
      if (Object.hasOwn(pupilLabels, id) && reader.peekTag() === 0xca) {
        const value = reader.float()
        pupils.set(id, { id, label: pupilLabels[id as PupilKey], value, offset: reader.offset - 4 })
        return
      }
      const label = scalarLabels.get(id)
      if (!label) return reader.skip()
      const value = reader.float()
      scalars.push({ id, label, value, offset: reader.offset - 4 })
    }
  })
  reader.finish()
  const supported = part === 'Body' ? ['0.0.2'] : ['0.0.1', '0.0.2', '0.0.3']
  check(supported.includes(version), reader.offset, 'Unsupported ' + part + ' version')
  check(fields.length, reader.offset, 'Missing ' + part + ' shape array')
  // Early Face maps predate the two highlight offsets. Do not synthesize keys
  // or make a partial group editable in a nonstandard layout.
  const maker = part === 'Face' && (version === '0.0.1' || version === '0.0.2')
  const keys = version === '0.0.1' ? pupilKeys.slice(2) : pupilKeys
  return {
    fields,
    skinLine,
    detail: maker || part === 'Body' ? detail : undefined,
    foreground: maker ? foreground : [],
    pupils:
      maker && pupils.size === keys.length && keys.every((key) => pupils.has(key))
        ? keys.map((key) => pupils.get(key)!)
        : [],
  }
}

function customFields(bytes: Uint8Array, custom: Span, maker: boolean) {
  let position = 0
  function section() {
    check(position + 4 <= bytes.length, custom.offset + position, 'Missing Custom section')
    const length = view(bytes).getUint32(position, true)
    position += 4
    const range = subspan(custom, position, length)
    const reader = new PackedReader(bytes.subarray(position, position + length), range.offset)
    position += length
    return reader
  }
  const scalars: ShapeField[] = []
  const face = shapeFields(section(), 'Face', scalars)
  const colors = maker ? skinColorFields() : undefined
  const body = shapeFields(section(), 'Body', scalars, colors)
  const hair = section()
  hair.map(() => hair.skip())
  hair.finish()
  check(position === bytes.length, custom.offset + position, 'Unexpected data inside Custom')
  return {
    fields: [...body.fields, ...face.fields],
    details: maker ? [face.detail, body.detail].filter((f) => f !== undefined) : [],
    scalars,
    ...(maker && body.skinLine && { skinLine: body.skinLine }),
    foreground: face.foreground,
    pupils: face.pupils,
    skinColors: colors?.finish() ?? [],
  }
}

export async function trailingExtension(source: ByteSource, tail: Span, signal?: AbortSignal) {
  assertOrigin(source, tail)
  if (!tail.length) return
  const bytes = await source.read(tail.offset, Math.min(13, tail.length), signal)
  // Older cards can have a separate length-prefixed KKEx record after all indexed blocks.
  if (
    bytes.length >= 5 &&
    view(bytes).getUint8(0) === 4 &&
    view(bytes).getUint32(1) === 0x4b4b4578
  ) {
    check(bytes.length >= 13, tail.offset, 'Truncated KKEx header')
    if (view(bytes).getUint32(5, true) === 2) {
      const size = view(bytes).getUint32(9, true)
      check(size > 0 && size <= tail.length - 13, tail.offset, 'Invalid KKEx v2 size')
      return subspan(tail, 13, size)
    }
    // Keep an unknown extension intact and do not claim its slots are stock.
    return null
  }
}

export async function cardResolvers(
  source: ByteSource,
  blocks: readonly CardBlock[],
  trailing: Span | null | undefined,
  signal?: AbortSignal,
) {
  const result: CharacterResolver[] = []
  if (trailing === null) throw new Error('Unsupported trailing KKEx version')
  const block = blocks.find((b) => b.name === 'KKEx')
  if (block) {
    assertOrigin(source, block)
    if (block.formatVersion !== '3' && block.formatVersion !== '2')
      throw new Error('Unsupported character KKEx version')
    const range = span(source, block.offset, block.length)
    result.push(
      await readCharacterResolver(
        source,
        { owner: 'block', version: Number(block.formatVersion), range },
        signal,
      ),
    )
  }
  if (trailing)
    result.push(
      await readCharacterResolver(source, { owner: 'tail', version: 2, range: trailing }, signal),
    )
  return result
}

// An embedded character starts at its product number, without the outer PNG.
// Only the surrounding format knows what follows the indexed block region.
export async function readCardEnvelope(source: ByteSource, start: number, signal?: AbortSignal) {
  // For all supported editions the product, two short strings and image size fit in 36 bytes.
  const header = await source.read(start, 36, signal)
  check(view(header).getInt32(0, true) === 100, start, 'Unsupported character card product')
  let pos = 4
  function shortString(maxLength: number) {
    const length = view(header).getUint8(pos++)
    check(length <= maxLength, start + pos - 1, 'Invalid header string length')
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(
      header.subarray(pos, pos + length),
    )
    pos += length
    return text
  }
  const edition = editions.get(shortString(21))
  check(edition, start + 4, 'Unknown character card marker')
  const version = shortString(5)
  check(version === '0.0.0', start + pos, 'Unsupported character card version')

  const previewSize = view(header).getInt32(pos, true)
  check(previewSize >= 0, start + pos, 'Negative face image size')
  const index = start + pos + 4 + previewSize
  const directorySize = view(await source.read(index, 4, signal)).getInt32(0, true)
  check(directorySize > 0 && directorySize <= 1024 * 1024, index, 'Invalid block table size')
  const table = await source.read(index + 4, directorySize + 8, signal)
  const dataSize = view(table).getBigInt64(directorySize, true)
  const dataOffset = index + 4 + table.length
  check(
    dataSize >= 0n && dataSize <= BigInt(source.size - dataOffset),
    dataOffset - 8,
    'Invalid block region',
  )
  const data = span(source, dataOffset, Number(dataSize))
  const blocks = directory(table.subarray(0, directorySize), index + 4, data)
  return { edition, version, data, blocks, directory: span(source, index + 4, directorySize) }
}

export async function readGarmentControls(
  source: ByteSource,
  blocks: readonly CardBlock[],
  trailing: Span | null | undefined,
  signal?: AbortSignal,
): Promise<GarmentControls | undefined> {
  return (await readSlotControls(source, blocks, trailing, [], signal)).garments
}

// Resolve both sets of IDs in one pass over the indexed and trailing plugins.
async function readSlotControls(
  source: ByteSource,
  blocks: readonly CardBlock[],
  trailing: Span | null | undefined,
  details: readonly ChoiceField[],
  signal?: AbortSignal,
): Promise<{
  garments: GarmentControls | undefined
  skinDetails: readonly ChoiceField[]
  skinDetailIssue?: string
}> {
  const block = blocks.find((entry) => entry.name === 'Coordinate')!
  assertOrigin(source, block)
  const controls =
    block.formatVersion === '0.0.0' && block.length <= 4 * 1024 * 1024
      ? garmentControls(await source.read(block.offset, block.length, signal), block.offset)
      : undefined
  if (!controls?.patterns.length && !details.length) return { garments: controls, skinDetails: [] }
  try {
    const plugins = await cardResolvers(source, blocks, trailing, signal)
    const refs = plugins.flatMap((p) => p.references)
    const skinDetails = details.filter((field) =>
      stockSkinDetail(field.id === 'face.detailId' ? 'face' : 'body', refs),
    )
    return {
      garments: controls?.patterns.length
        ? excludeModPatterns(
            controls,
            refs.map((r) => r.property),
          )
        : controls,
      skinDetails,
      ...(skinDetails.length !== details.length && {
        skinDetailIssue: 'Preserved resolver-owned skin details',
      }),
    }
  } catch (error) {
    signal?.throwIfAborted()
    const message = error instanceof Error ? error.message : String(error)
    return {
      garments: controls?.patterns.length
        ? {
            colors: controls.colors,
            patterns: [],
            outfits: [],
            patternIssue: 'Pattern editing unavailable: ' + message,
          }
        : controls,
      skinDetails: [],
      ...(details.length && { skinDetailIssue: 'Skin detail editing unavailable: ' + message }),
    }
  }
}

export async function readCard(source: ByteSource, signal?: AbortSignal): Promise<CharacterCard> {
  const start = await pngEnd(source, signal)
  const { edition, version, data, blocks } = await readCardEnvelope(source, start, signal)
  const custom = blocks.find((entry) => entry.name === 'Custom')!
  check(custom.formatVersion === '0.0.0', custom.offset, 'Unsupported Custom version')
  check(custom.length <= 4 * 1024 * 1024, custom.offset, 'Custom block exceeds the editing limit')
  const end = data.offset + data.length
  const tail = span(source, end, source.size - end)
  const trailing = await trailingExtension(source, tail, signal)
  const maker = (edition === 'KK' || edition === 'KK SP') && version === '0.0.0'
  const { details, ...customData } = customFields(
    await source.read(custom.offset, custom.length, signal),
    custom,
    maker,
  )
  const { garments, ...slots } = maker
    ? await readSlotControls(source, blocks, trailing, details, signal)
    : { garments: undefined, skinDetails: [] }
  const sex = await makerSex(
    source,
    blocks.find((block) => block.name === 'Parameter')!,
    signal,
  )
  return {
    version: edition + ' ' + version,
    garmentColors: garments?.colors ?? [],
    garmentPatterns: garments?.patterns ?? [],
    ...(garments?.patternIssue && { garmentPatternIssue: garments.patternIssue }),
    ...customData,
    ...slots,
    pupils: maker ? customData.pupils : [],
    foreground: maker ? customData.foreground : [],
    ...(maker
      ? await statusFields(
          source,
          blocks.find((block) => block.name === 'Status')!,
          signal,
        )
      : opaqueStatus),
    blocks,
    tail,
    ...(sex !== undefined && { sex }),
  }
}
