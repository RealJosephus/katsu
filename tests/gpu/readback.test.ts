import { expect, it } from 'vitest'
import { verifyReadback } from '../../src/gpu/readback'

// Independent CPU reference in top-left pixel coordinates. Padding is not image data.
function reference() {
  const buffer = new ArrayBuffer(4096)
  const bytes = new Uint8Array(buffer).fill(0xcc)
  const view = new DataView(buffer)
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 8; x++) {
      const pixel = 256 * y + x * 4
      const mask = x < 6
      let id = 0
      let depth = 0
      let rgba = [0, 0, 0, 0]
      if (mask && x >= 2 && y !== 3) {
        id = 16_777_259
        depth = 0.75
        rgba = [0, 255, 0, 255]
      }
      if (x < 4 && y < 2) {
        id = 17
        depth = 0.25
        rgba = [255, 0, 0, 255]
      }
      view.setUint32(pixel, id, true)
      bytes.set(rgba, 1024 + pixel)
      view.setFloat32(2048 + pixel, depth, true)
      bytes[3072 + 256 * y + x] = mask ? 90 : 0
    }
  }
  return view
}

it('reads the overlap and ignores row padding', () => {
  expect(verifyReadback(reference().buffer)).toEqual({
    pixels: 32,
    visiblePixels: 16,
    pickedId: 17,
    depth: 0.25,
    stencil: 90,
  })
})

it('rejects a partial map before reading any pixels', () => {
  expect(() => verifyReadback(new ArrayBuffer(4095))).toThrow('Incomplete')
})

it.each([
  ['foreground overwritten', 2, 1, 16_777_259],
  ['occluder missing', 2, 3, 16_777_259],
  ['stencil ignored', 6, 2, 16_777_259],
  ['float32 ID conversion', 4, 0, Math.fround(16_777_259)],
] as const)('rejects incorrect picking when %s', (_, x, y, id) => {
  const data = reference()
  data.setUint32(y * 256 + x * 4, id, true)
  expect(() => verifyReadback(data.buffer)).toThrow(`Object ID (${x}, ${y})`)
})

it('checks color and stencil independently of picking', () => {
  const color = reference()
  color.setUint8(1024 + 3, 0)
  expect(() => verifyReadback(color.buffer)).toThrow('Color (0, 0)')
  const stencil = reference()
  stencil.setUint8(3072 + 3 * 256 + 5, 0)
  expect(() => verifyReadback(stencil.buffer)).toThrow('Stencil (5, 3)')
})

it.each([Number.NaN, Number.POSITIVE_INFINITY, 0, 0.25 + 2 ** -21])(
  'detects wrong depth %s even with the correct front object',
  (depth) => {
    const data = reference()
    data.setFloat32(2048 + 4, depth, true)
    expect(() => verifyReadback(data.buffer)).toThrow('Depth (1, 0)')
  },
)
