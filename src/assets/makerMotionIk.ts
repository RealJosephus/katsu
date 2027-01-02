import { crc32 } from '../io/crc32'

export interface MakerIkPart {
  readonly target: string
  readonly position: number
  readonly rotation: number
  readonly pole: string
  readonly bend: number
}

export interface MakerIkCorrection {
  readonly control: number
  /** Translation followed by Euler angles, relative to the neutral setting. */
  readonly small: Float32Array
  readonly large: Float32Array
}

export interface MakerMotionIk {
  readonly name: string
  /** Left hand, right hand, left foot, right foot. */
  readonly parts: readonly MakerIkPart[]
  /** Each limb owns an even end slot and the following odd pole slot. */
  readonly corrections: ReadonlyMap<number, readonly MakerIkCorrection[]>
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** Binary TextAsset sharing the AnimatorController's export name. The
 * original Maker has a single partner at index zero, including male cards. */
export function parseMakerMotionIk(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  let offset = 0
  function fail(reason: string): never {
    throw new Error(reason + ' in Maker motion IK at byte ' + offset)
  }
  function take(n: number) {
    if (n > data.length - offset) fail('Truncated field')
    offset += n
    return offset - n
  }
  function integer(max: number) {
    const n = view.getInt32(take(4), true)
    if (n < 0 || n > max) fail('Unsupported integer ' + n)
    return n
  }
  function scalar() {
    const n = view.getFloat32(take(4), true)
    if (!Number.isFinite(n)) fail('Non-finite value')
    return n
  }
  function weight() {
    const n = scalar()
    if (n < 0 || n > 1) fail('Invalid weight')
    return n
  }
  function text() {
    // At most two groups of the .NET seven-bit UTF-8 byte count fit the name budget.
    const first = view.getUint8(take(1))
    let size = first
    if (first >= 128) {
      const second = view.getUint8(take(1))
      if (second === 0 || second >= 128) fail('Invalid length prefix')
      size = (first & 127) + second * 128
    }
    if (!size || size > 4096) fail('Invalid name length')
    const start = take(size)
    const raw = data.subarray(start, offset)
    const value = utf8.decode(raw)
    if (value.includes('\0')) fail('Invalid name')
    return { value, raw }
  }
  const states = new Map<number, MakerMotionIk>()
  const count = integer(4096)
  if (!count) fail('Empty state list')
  let budget = 65536
  for (let i = 0; i < count; i++) {
    const { value: name, raw } = text()
    const hash = crc32(raw)
    if (states.has(hash)) fail('Duplicate or ambiguous state')
    const parts = Array.from({ length: 4 }, () => {
      integer(0) // Target partner
      return {
        target: text().value,
        position: weight(),
        rotation: weight(),
        pole: text().value,
        bend: weight(),
      }
    })
    const corrections = new Map<number, MakerIkCorrection[]>()
    const size = integer(8)
    for (let j = 0; j < size; j++) {
      const slot = integer(7)
      if (corrections.has(slot)) fail('Duplicate correction slot')
      integer(0) // Partner supplying the shape controls
      const length = integer(budget)
      budget -= length
      const drivers = []
      for (let k = 0; k < length; k++) {
        const control = integer(43)
        const small = Float32Array.from({ length: 6 }, scalar)
        const large = Float32Array.from({ length: 6 }, scalar)
        drivers.push({ control, small, large })
      }
      corrections.set(slot, drivers)
    }
    states.set(hash, { name, parts, corrections })
  }
  if (offset !== data.length) fail('Trailing data')
  return states
}

export function selectMakerMotionIk(
  states: ReadonlyMap<number, MakerMotionIk>,
  hash: number,
  name: string,
) {
  const state = states.get(hash)
  if (!state || state.name !== name) throw new Error('Missing Maker motion IK state: ' + name)
  return state
}
