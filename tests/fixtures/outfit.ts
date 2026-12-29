import { encode } from '@msgpack/msgpack'
import { sampleCoordinate, samplePreview } from './kk'

export function sampleOutfit() {
  const marker = new TextEncoder().encode('\u3010KoiKatuClothes\u3011')
  const version = new TextEncoder().encode('0.0.0')
  const name = new TextEncoder().encode('Travel')
  const coordinate = sampleCoordinate()
  const extension = encode({ example: [1, { data: Uint8Array.of(0, 3, 5, 7) }] })
  function size(bytes: Uint8Array) {
    const field = new Uint8Array(4)
    new DataView(field.buffer).setUint32(0, bytes.length, true)
    return field
  }
  return Uint8Array.from([
    ...samplePreview(),
    100,
    0,
    0,
    0,
    marker.length,
    ...marker,
    version.length,
    ...version,
    name.length,
    ...name,
    ...size(coordinate),
    ...coordinate,
    4,
    75,
    75,
    69,
    120,
    3,
    0,
    0,
    0,
    ...size(extension),
    ...extension,
  ])
}
