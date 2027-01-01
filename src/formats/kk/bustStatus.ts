import type { PackedReader } from './pack'

export const bustMaskKeys = Array.from(
  { length: 18 },
  (_, i) => 'status.disableBustShapeMask.' + Math.floor(i / 9) + '.' + (i % 9),
)
export const standRateKey = 'status.nipStandRate'

/** The original rectangular array stores dimensions followed by a flat
 * row-major payload. Keep other shapes and encodings opaque. */
export function bustStatusFields(bytes: Uint8Array, start: number) {
  let flags: Uint8Array | undefined
  let first = 0
  let rate: { offset: number; value: number } | undefined
  return {
    read(key: string, reader: PackedReader) {
      const offset = reader.offset
      if (key === 'disableBustShapeMask') {
        reader.skip()
        const data = bytes.subarray(offset - start, reader.offset - start)
        // [2, 9, bool[18]] with a fixarray header and an array16 payload.
        if (
          data.length === 24 &&
          data[0] === 0x93 &&
          data[1] === 2 &&
          data[2] === 9 &&
          data[3] === 0xdc &&
          data[4] === 0 &&
          data[5] === 18 &&
          data.subarray(6).every((b) => b === 0xc2 || b === 0xc3)
        ) {
          flags = data.subarray(6)
          first = offset + 6
        }
        return true
      }
      if (key !== 'nipStandRate' || reader.peekTag() !== 0xca) return false
      const value = reader.float()
      if (value >= 0 && value <= 1) rate = { offset: offset + 1, value }
      return true
    },
    finish() {
      if (!flags || !rate) return []
      return [
        ...Array.from(flags, (flag, i) => ({
          id: bustMaskKeys[i]!,
          label: (i < 9 ? 'Left' : 'Right') + ' bust mask for control ' + (5 + (i % 9)),
          value: flag - 0xc2,
          offset: first + i,
          encoding: 'bool' as const,
          unit: 'flag' as const,
        })),
        {
          id: standRateKey,
          label: 'Nipple stand rate',
          ...rate,
          encoding: 'f32be' as const,
          unit: 'weight' as const,
        },
      ]
    },
  }
}
