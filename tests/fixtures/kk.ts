import { encode } from '@msgpack/msgpack'

function join(...parts: Uint8Array[]) {
  const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, 0))
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.length
  }
  return bytes
}

function length(value: number, width = 4) {
  const result = new Uint8Array(width)
  new DataView(result.buffer).setUint32(0, value, true)
  return result
}

function sized(bytes: Uint8Array) {
  return join(length(bytes.length), bytes)
}

function short(value: string) {
  const text = new TextEncoder().encode(value)
  return join(Uint8Array.of(text.length), text)
}

// Single RGB pixel used by the synthetic PNG fixtures.
export function samplePreview() {
  return Uint8Array.from(
    atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQD88GAAF6AOLRQJi/AAAAAElFTkSuQmCC',
    ),
    (character) => character.charCodeAt(0),
  )
}

export function sampleCoordinate(
  sun = false,
  clothes?: Uint8Array,
  accessory?: Uint8Array,
  enabled = false,
  makeup?: Uint8Array,
) {
  return join(
    sized(clothes ?? encode({ version: sun ? '0.0.2' : '0.0.1', parts: Array(9).fill({ id: 0 }) })),
    sized(accessory ?? encode({ version: '0.0.2', parts: Array(20).fill({ type: 120, id: 0 }) })),
    Uint8Array.of(enabled ? 1 : 0),
    sized(makeup ?? encode({ version: '0.0.0' })),
  )
}

// An independent shape-editing fixture.
export function sampleCard(
  edition: 'KK' | 'KK SP' | 'KKS' = 'KK',
  withScalars = false,
  status?: Uint8Array,
  faceFields?: Record<string, unknown>,
  bodyFields?: Record<string, unknown>,
  coordinates?: readonly Uint8Array[],
  extension?: Uint8Array,
  sex: 0 | 1 = 1,
  parameterFields: Record<string, unknown> = {},
) {
  const preview = samplePreview()
  const sun = edition === 'KKS'
  const suffix = sun ? 'Sun' : edition === 'KK SP' ? 'SP' : ''
  const custom = join(
    sized(
      encode(
        {
          version: sun ? '0.0.3' : '0.0.2',
          shapeValueFace: Array(52).fill(0.5),
          ...faceFields,
          ...(withScalars && {
            detailPower: 0.25,
            cheekGlossPower: 0.31,
            nested: { detailPower: 0.8 },
          }),
        },
        { forceFloat32: true },
      ),
    ),
    sized(
      encode(
        {
          version: '0.0.2',
          shapeValueBody: Array(44).fill(0.5),
          ...bodyFields,
          ...(withScalars && {
            bustSoftness: 0.375,
            bustWeight: 0.625,
            areolaSize: 0.75,
            detailPower: 0.875,
            skinGlossPower: 0.125,
          }),
        },
        { forceFloat32: true },
      ),
    ),
    sized(encode({ version: sun ? '0.0.5' : '0.0.4' })),
  )
  const outfit = sampleCoordinate(sun)
  const blocks: [string, string, Uint8Array][] = [
    ['Custom', '0.0.0', custom],
    ['Coordinate', '0.0.0', encode(coordinates ?? [outfit])],
    [
      'Parameter',
      '0.0.5',
      encode({ version: '0.0.5', sex, firstname: 'Sample', ...parameterFields }),
    ],
    ['Status', '0.0.0', status ?? encode({ version: '0.0.0', coordinateType: 0 })],
  ]
  if (sun) blocks.push(['About', '0.0.0', encode({ version: '0.0.0' })])
  if (extension) blocks.splice(2, 0, ['KKEx', '3', extension])
  let total = 0
  const lstInfo = blocks.map(([name, version, data]) => {
    const pos = total
    total += data.length
    return { name, version, pos, size: data.length }
  })
  return join(
    preview,
    length(100),
    short('\u3010KoiKatuChara' + suffix + '\u3011'),
    short('0.0.0'),
    sized(preview),
    sized(encode({ lstInfo })),
    length(total, 8),
    ...blocks.map(([, , data]) => data),
  )
}

export function trackingCard(
  overrides: Record<string, unknown> = {},
  edition: 'KK' | 'KK SP' | 'KKS' = 'KK',
  face: Record<string, unknown> = {},
) {
  // Keep the five target properties apart. Integral Single values retain
  // their float32 tags even at the ends of the sliders.
  const entries = Object.entries({
    version: '0.0.0',
    neckTargetAngle: 0,
    eyesTargetType: 0,
    nested: { eyesLookPtn: 4, neckTargetAngle: 11 },
    eyesPtn: 0,
    eyesBlink: true,
    eyesTargetRange: 1,
    neckLookPtn: 3,
    eyesOpenMax: 0.625,
    eyesTargetRate: 1,
    neckTargetType: 0,
    eyesLookPtn: 1,
    neckTargetRate: 1,
    mouthOpenMax: 0.25,
    neckTargetRange: 1,
    eyesTargetAngle: 0,
    ...overrides,
  }).filter(([, v]) => v !== undefined)
  const data = Buffer.concat([
    Buffer.of(0xde, 0, entries.length),
    ...entries.flatMap(([k, v]) => [
      encode(k),
      encode(v, { forceFloat32: true, forceIntegerToFloat: /Angle$|Range$|Rate$/.test(k) }),
    ]),
  ])
  return join(
    sampleCard(edition, true, data, { foregroundEyes: 0, foregroundEyebrow: 0, ...face }),
    Uint8Array.of(32, 22),
  )
}
