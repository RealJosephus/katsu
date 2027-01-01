import type { ShapeFactors } from './shapeCurves'

type Channels = readonly (readonly [number, readonly number[]])[]
const f = Math.fround

/** Resolve and validate track masks once. The shape sampler replaces each
 * dirty row, so unchanged frames can reuse the rounded source components. */
export function makerBodyTracks(
  joint: (name: string) => number,
  validate: (name: string, channels: Channels) => void,
) {
  function read(row: Float64Array) {
    return {
      x: f(row[0]!),
      y: f(row[1]!),
      z: f(row[2]!),
      rx: f(row[3]!),
      ry: f(row[4]!),
      rz: f(row[5]!),
      sx: f(row[6]!),
      sy: f(row[7]!),
      sz: f(row[8]!),
    }
  }
  function source(suffix: string, ...channels: Channels) {
    const name = 'cf_a_' + suffix
    validate(name, channels)
    let previous: { row: Float64Array; value: ReturnType<typeof read> } | undefined
    return (factors: ShapeFactors) => {
      const row = factors.get(name)
      if (!row) throw new Error('Missing Maker source: ' + name)
      if (previous?.row !== row) previous = { row, value: read(row) }
      return previous.value
    }
  }
  return { joint, source }
}

export type MakerBodyTracks = ReturnType<typeof makerBodyTracks>

export function setBodyScale(out: Float64Array, offset: number, x: number, y: number, z: number) {
  out[offset + 7] = f(x)
  out[offset + 8] = f(y)
  out[offset + 9] = f(z)
  if (
    !Number.isFinite(out[offset + 7]) ||
    !Number.isFinite(out[offset + 8]) ||
    !Number.isFinite(out[offset + 9])
  )
    throw new Error('Non-finite Maker body scale')
}
