import type { PackedReader } from './pack'

export function vector4(r: PackedReader) {
  if (r.array() !== 4) r.fail('Invalid Maker color or layout length')
  return [r.float(), r.float(), r.float(), r.float()] as const
}

function pair<T>(read: (r: PackedReader) => T) {
  return (r: PackedReader) => {
    if (r.array() !== 2) r.fail('Invalid Maker face paint count')
    return [read(r), read(r)] as const
  }
}

/** Custom.Face and Coordinate share the makeup payload. Their enclosing
 * readers enforce their own version and unknown-field policies. */
export const makeupFields = {
  eyeshadowId: (r: PackedReader) => r.int32(),
  eyeshadowColor: vector4,
  cheekId: (r: PackedReader) => r.int32(),
  cheekColor: vector4,
  lipId: (r: PackedReader) => r.int32(),
  lipColor: vector4,
  paintId: pair((r) => r.int32()),
  paintColor: pair(vector4),
  paintLayout: pair(vector4),
}
