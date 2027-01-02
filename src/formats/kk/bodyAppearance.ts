import { span, subspan, type ByteSource } from '../../io/source'
import { cardResolvers, readCardEnvelope, trailingExtension } from './index'
import { paintFields, paintLayoutIds, vector4 } from './makeup'
import { PackedReader } from './pack'
import { pngEnd } from './png'
import { stockSkinDetail } from './skinDetails'

const fields = {
  ...paintFields,
  paintLayoutId: paintLayoutIds,
  sunburnId: (r: PackedReader) => r.int32(),
  nipId: (r: PackedReader) => r.int32(),
  nipColor: vector4,
  nipGlossPower: (r: PackedReader) => r.float(),
  underhairId: (r: PackedReader) => r.int32(),
  underhairColor: vector4,
  nailGlossPower: (r: PackedReader) => r.float(),
}
type Layers = { readonly [K in keyof typeof fields]: ReturnType<(typeof fields)[K]> }

function bodyLayers(r: PackedReader) {
  const values: Record<string, unknown> = {}
  let version = ''
  r.map((key) => {
    if (key === 'version') version = r.string()
    else if (Object.hasOwn(fields, key)) values[key] = fields[key as keyof Layers](r)
    else r.skip()
  })
  r.finish()
  if (version !== '0.0.2' || Object.keys(fields).some((k) => !Object.hasOwn(values, k)))
    r.fail('Incomplete or unsupported Maker body layers')
  return values as Layers
}

/** Read the two body paints from Custom.Body. Coordinate makeup may
 * replace the face paint pair, but never changes the body pair. */
export async function readMakerBodyAppearance(card: ByteSource, signal?: AbortSignal) {
  const { edition, blocks, data } = await readCardEnvelope(card, await pngEnd(card, signal), signal)
  const custom = blocks.find((b) => b.name === 'Custom')!
  const parameter = blocks.find((b) => b.name === 'Parameter')!
  const status = blocks.find((b) => b.name === 'Status')!
  const limit = 1024 * 1024
  if (
    (edition !== 'KK' && edition !== 'KK SP') ||
    custom.formatVersion !== '0.0.0' ||
    parameter.formatVersion !== '0.0.5' ||
    parameter.length > limit ||
    status.formatVersion !== '0.0.0' ||
    status.length > limit
  )
    throw new Error('Unsupported Maker body appearance')

  const end = data.offset + data.length
  const tail = await trailingExtension(card, span(card, end, card.size - end), signal)
  for (const { references } of await cardResolvers(card, blocks, tail, signal)) {
    if (!stockSkinDetail('body', references)) throw new Error('Unresolved Maker body detail')
    for (const { category, property } of references) {
      if (
        category === 3 ||
        (category !== undefined && category >= 421 && category <= 424) ||
        /(^|\.)(nipId|sunburnId|underhairId|PaintLayoutID[12])$/.test(property) ||
        (/(^|\.)PaintID[12]$/.test(property) &&
          category !== 405 &&
          !/(^|\.)ChaFileFace\./.test(property))
      )
        throw new Error('Unresolved Maker body layer references')
    }
  }

  const params = new PackedReader(
    await card.read(parameter.offset, parameter.length, signal),
    parameter.offset,
  )
  let sex: number | undefined,
    profile: number | undefined,
    version = ''
  params.map((k) => {
    if (k === 'sex') sex = params.natural()
    else if (k === 'exType') profile = params.int32()
    else if (k === 'version') version = params.string()
    else params.skip()
  })
  params.finish()
  // The extra male profile uses another prefab and another template.
  if (
    version !== parameter.formatVersion ||
    (sex !== 0 && sex !== 1) ||
    (sex === 0 && profile !== 0)
  )
    throw new Error('Unsupported Maker body profile')

  async function section(offset: number) {
    const header = subspan(custom, offset, 4)
    const b = await card.read(header.offset, 4, signal)
    const length = new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(0, true)
    if (!length || length > limit) throw new Error('Invalid Maker appearance section length')
    return subspan(custom, offset + 4, length)
  }
  const face = await section(0)
  const body = await section(4 + face.length)
  const layers = bodyLayers(
    new PackedReader(await card.read(body.offset, body.length, signal), body.offset),
  )
  const state = new PackedReader(
    await card.read(status.offset, status.length, signal),
    status.offset,
  )
  let levels: Uint8Array | undefined
  version = ''
  state.map((k) => {
    if (k === 'siruLv') levels = state.binary()
    else if (k === 'version') version = state.string()
    else state.skip()
  })
  state.finish()
  if (version !== status.formatVersion || levels?.length !== 5)
    throw new Error('Invalid Maker body status')
  signal?.throwIfAborted()
  return { ...layers, sex, liquid: [levels[1]!, levels[2]!, levels[3]!, levels[4]!] as const }
}
export type BodyAppearance = Awaited<ReturnType<typeof readMakerBodyAppearance>>
