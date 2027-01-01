import type { MakerTexture } from '../assets/makerTextures'
import type { Point } from './camera'
import { clamp } from './lookMath'

export interface MakerLineSettings {
  readonly lineWidth: number
  readonly line: readonly [number, number, number, number]
  readonly quality: Parameters<typeof makerAnisotropy>[1]
}

export interface MakerEyeEnvironment {
  /** Scene shadow controls in linear space. The alpha is a signed adjustment. */
  readonly ambientShadow: readonly [number, number, number, number]
  readonly ramp: MakerTexture
  readonly rampST: readonly [number, number, number, number]
  /** Effective sampler setting after applying the scene quality override. */
  readonly rampAnisotropy: number
}

export interface MakerDirectLight {
  readonly toLight: Point
  /** Linear light color including intensity. */
  readonly color: Point
}

export interface EyeLightFrame {
  readonly direction: Point
  readonly gain: Point
}

/** Maker's forced quality mode raises positive levels below eight. A
 * source level of zero opts out even when the scene forces filtering. */
export function makerAnisotropy(source: number, mode: 'disabled' | 'enabled' | 'forced') {
  if (!Number.isInteger(source) || source < 0 || source > 16)
    throw new RangeError('Invalid Maker source anisotropy')
  switch (mode) {
    case 'disabled':
      return 1
    case 'enabled':
      return Math.max(1, source)
    case 'forced':
      return source === 0 ? 1 : Math.max(8, source)
    default:
      throw new RangeError('Invalid Maker texture quality')
  }
}

function check(values: readonly number[], size: number, label: string) {
  if (values.length !== size || values.some((v) => !Number.isFinite(Math.fround(v))))
    throw new RangeError('Invalid Maker ' + label)
}

export function makerShadow(ambientShadow: MakerEyeEnvironment['ambientShadow']) {
  check(ambientShadow, 4, 'ambient shadow')
  const adjustment = ambientShadow[3]
  const base = (value: number) =>
    clamp(adjustment > 0 ? 1 - (1 - adjustment) * (1 - value) : value * (1 + adjustment))
  return [base(ambientShadow[0]), base(ambientShadow[1]), base(ambientShadow[2])] as const
}

/** Eyelids, brows and eye whites use the scene ramp. Irises use a continuous
 * response with the same shadow color and light intensity. */
export function createEyeLighting({
  ambientShadow,
  ramp,
  rampST,
  rampAnisotropy,
}: MakerEyeEnvironment) {
  const shadow = makerShadow(ambientShadow)
  check(rampST, 4, 'ramp transform')
  if (ramp.srgb || ramp.repeat || (ramp.mipCount ?? 1) !== 1)
    throw new RangeError('Expected a linear, clamped Maker eye ramp')
  if (!Number.isInteger(rampAnisotropy) || rampAnisotropy < 1 || rampAnisotropy > 16)
    throw new RangeError('Invalid Maker ramp anisotropy')
  return {
    shadow,
    tint(color: Point): Point {
      check(color, 3, 'eye shadow tint')
      function overlay(i: 0 | 1 | 2) {
        const c = color[i]
        return clamp(c > 0.5 ? 1 - 2 * (1 - c) * (1 - shadow[i]) : 2 * c * shadow[i])
      }
      return [overlay(0), overlay(1), overlay(2)]
    },
    frame(light: MakerDirectLight | null): EyeLightFrame {
      let direction: Point = [0, 0, 0]
      if (light) {
        check(light.color, 3, 'light color')
        check(light.toLight, 3, 'light direction')
        const [x, y, z] = light.toLight
        const length = Math.hypot(x, y, z)
        if (!length || light.color.some((c) => c < 0))
          throw new RangeError('Invalid Maker directional light')
        direction = [x / length, y / length, z / length]
      }
      const gain = (i: 0 | 1 | 2) => Math.max(ambientShadow[i], 0.4 + 0.6 * (light?.color[i] ?? 0))
      return { direction, gain: [gain(0), gain(1), gain(2)] }
    },
  }
}
