export const probeWidth = 8
export const probeHeight = 4
export const rowBytes = 256
export const planeBytes = rowBytes * probeHeight

export interface ProbeReadback {
  readonly pixels: number
  readonly visiblePixels: number
  readonly pickedId: number
  readonly depth: number
  readonly stencil: number
}

// The back rectangle overlaps the foreground, the stencil mask and a depth-only
// occluder. Its ID is intentionally not exactly representable in a float32.
const front = { id: 17, rgba: 0xff0000ff, depth: 0.25 }
const back = { id: 0x0100002b, rgba: 0xff00ff00, depth: 0.75 }
const empty = { id: 0, rgba: 0, depth: 0 }
const coverage = [
  [front, front, front, front, back, back, empty, empty],
  [front, front, front, front, back, back, empty, empty],
  [empty, empty, back, back, back, back, empty, empty],
  [empty, empty, empty, empty, empty, empty, empty, empty],
]

/** Check four padded image planes before publishing the pixel at the overlap. */
export function verifyReadback(buffer: ArrayBuffer): ProbeReadback {
  if (buffer.byteLength !== planeBytes * 4) throw new RangeError('Incomplete GPU readback')
  const view = new DataView(buffer)
  let visiblePixels = 0
  for (const [y, row] of coverage.entries()) {
    for (const [x, expected] of row.entries()) {
      const offset = y * rowBytes + x * 4
      const id = view.getUint32(offset, true)
      const rgba = view.getUint32(planeBytes + offset, true)
      const depth = view.getFloat32(planeBytes * 2 + offset, true)
      const stencil = view.getUint8(planeBytes * 3 + y * rowBytes + x)
      const expectedStencil = x < 6 ? 0x5a : 0
      const at = `(${x}, ${y})`
      if (stencil !== expectedStencil)
        throw new Error(`Stencil ${at}: expected ${expectedStencil}, got ${stencil}`)
      if (id !== expected.id) throw new Error(`Object ID ${at}: expected ${expected.id}, got ${id}`)
      if (rgba !== expected.rgba)
        throw new Error(`Color ${at}: expected ${expected.rgba}, got ${rgba}`)
      // The submitted depths are binary fractions. Allow two float32 steps at 1.
      if (!(Math.abs(depth - expected.depth) <= 2 ** -22)) {
        throw new Error(`Depth ${at}: expected ${expected.depth}, got ${depth}`)
      }
      if (id !== 0) visiblePixels++
    }
  }
  const pick = rowBytes + 2 * 4
  return {
    pixels: probeWidth * probeHeight,
    visiblePixels,
    pickedId: view.getUint32(pick, true),
    depth: view.getFloat32(planeBytes * 2 + pick, true),
    stencil: view.getUint8(planeBytes * 3 + rowBytes + 2),
  }
}
