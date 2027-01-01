import type { MakerSkinAttributes } from '../scene/makerSkin'
import { checkVector } from './skinInput'

/** Interleave the three overlay coordinates and packed vertex color in
 * one stream. Unity repeats UV3 when UV4 is missing on a body mesh. */
export function packSkinAttributes(
  { uv2, uv3, uv4, colors }: MakerSkinAttributes,
  vertices: number,
) {
  checkVector(uv2, vertices * 2, 'skin UV2')
  checkVector(uv3, vertices * 2, 'skin UV3')
  if (uv4 !== undefined) checkVector(uv4, vertices * 2, 'skin UV4')
  if (colors !== undefined && (!(colors instanceof Uint8Array) || colors.length !== vertices * 4))
    throw new RangeError('Invalid skin vertex colors')
  const last = uv4 ?? uv3
  const stream = new Float32Array(vertices * 7)
  const bytes = new Uint8Array(stream.buffer)
  for (let i = 0; i < vertices; i++) {
    const dst = i * 7
    const src = i * 2
    stream[dst] = uv2[src]!
    stream[dst + 1] = uv2[src + 1]!
    stream[dst + 2] = uv3[src]!
    stream[dst + 3] = uv3[src + 1]!
    stream[dst + 4] = last[src]!
    stream[dst + 5] = last[src + 1]!
    const color = (dst + 6) * 4
    for (let c = 0; c < 4; c++) bytes[color + c] = colors?.[i * 4 + c] ?? 255
  }
  return stream
}
