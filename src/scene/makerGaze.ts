import type { EyeLimits } from '../assets/makerGaze'

export interface EyeRates {
  readonly left: number
  readonly right: number
  readonly vertical: number
}

const f = Math.fround
function inverse(from: number, to: number, angle: number) {
  const scale = f(to) - f(from)
  if (!Number.isFinite(scale) || !scale) throw new RangeError('Invalid Maker eye angle range')
  // Mono keeps the subtraction in extended precision until InverseLerp returns.
  return Math.min(1, Math.max(0, f((f(angle) - f(from)) / scale)))
}

/** EyeLookCalc mirrors the interval for the right eye. Only the left eye's
 * elevation drives the vertical channel shared by the eyelids and both irises. */
export function makerGazeRates(
  limits: EyeLimits,
  leftHorizontal: number,
  rightHorizontal: number,
  leftVertical: number,
): EyeRates {
  const { minimum, maximum, up, down } = limits
  const negative = Math.min(up, down),
    positive = Math.max(up, down)
  if (
    !(minimum < maximum && negative < 0 && positive > 0) ||
    ![minimum, maximum, up, down, leftHorizontal, rightHorizontal, leftVertical].every((n) =>
      Number.isFinite(f(n)),
    )
  )
    throw new RangeError('Invalid Maker eye angles')
  return {
    left: f(-1 + 2 * inverse(minimum, maximum, leftHorizontal)),
    right: f(-1 + 2 * inverse(-maximum, -minimum, rightHorizontal)),
    vertical:
      leftVertical >= 0 ? -inverse(0, positive, leftVertical) : inverse(0, negative, leftVertical),
  }
}
