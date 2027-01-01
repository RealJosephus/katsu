import { pupilKeys, type PupilKey } from '../formats/kk/labels'
import type { EyeRates } from './makerGaze'

type Transform = readonly [number, number, number, number]
export interface PupilTransforms {
  readonly base: Transform
  readonly upper: Transform
  readonly lower: Transform
  readonly rotation?: number
}

const f = Math.fround
const power = f(0.001)
const horizontalPower = f(power * f(0.8))
const verticalPower = f(power * 0.5)
type HighlightScale = readonly [number, number]
export interface PupilShake {
  readonly timer: number
  readonly scale: HighlightScale
}

export const initialShake: PupilShake = { timer: 0, scale: [1, 1] }

/** Advance one iris after drawing it with the current scale. The clock
 * runs once for the material and once more per shaking highlight. */
export function advancePupilShake(
  state: PupilShake,
  enabled: boolean,
  seconds: number,
  random = Math.random,
): PupilShake {
  const dt = f(seconds)
  if (!Number.isFinite(dt) || seconds < 0) throw new RangeError('Invalid Maker pupil interval')
  const change = state.timer > f(0.3)
  let timer = f((change ? 0 : state.timer) + dt)
  let scale = state.scale
  if (enabled) {
    for (let i = 0; i < 2; i++) {
      // Each highlight draws a new pair. Both use the last pair on the next frame.
      if (change) scale = [f(1 + random()), f(1 + 0.5 * random())]
      timer = f(timer + dt)
    }
  }
  if (!Number.isFinite(timer)) throw new RangeError('Maker pupil clock overflow')
  return { timer, scale }
}

function lerp(from: number, to: number, amount: number) {
  // Keep the intermediate product until Lerp returns the interpolated float.
  return f(f(from) + (f(to) - f(from)) * Math.min(1, Math.max(0, f(amount))))
}

/** Face shape 33 rotates the two iris textures in opposite directions.
 * The highlight and expression layers retain their original orientation. */
export function makerIrisRotations(tilt: number) {
  if (!Number.isFinite(f(tilt))) throw new RangeError('Invalid Maker eye tilt')
  return [lerp(0.02, -0.02, tilt), lerp(-0.02, 0.02, tilt)] as const
}

/** EyeLookMaterialControll consumes the last completed look update. Extended
 * card values survive editing, but the material's own interpolations saturate. */
export function makerPupils(
  values: Readonly<Record<PupilKey, number>>,
  rates: EyeRates,
  shake?: readonly [HighlightScale, HighlightScale],
) {
  if (
    pupilKeys.some((key) => !Number.isFinite(values[key])) ||
    ![rates.left, rates.right, rates.vertical].every((n) => Number.isFinite(f(n)))
  )
    throw new RangeError('Invalid Maker pupil inputs')
  const up = lerp(0.1, -0.1, values['face.hlUpY'])
  const down = lerp(0.1, -0.1, values['face.hlDownY'])
  const spacing = lerp(0.2, -0.6, values['face.pupilX'])
  const height = lerp(-0.5, 0.5, values['face.pupilY'])
  const sx = lerp(1.8, -0.2, values['face.pupilWidth'])
  const sy = lerp(1.8, -0.2, values['face.pupilHeight'])
  const gainX = lerp(1, 5, sx)
  const gainY = lerp(1, 5, sy)

  function eye(horizontal: number, offset: number, scale?: HighlightScale): PupilTransforms {
    let x = f(f(horizontal) + offset)
    let y = f(f(rates.vertical) + height)
    const length = f(Math.sqrt(f(x * x + y * y)))
    if (length > 1) {
      x = f(x / length)
      y = f(y / length)
    }
    if (scale && !(scale[0] >= 1 && scale[0] <= 2 && scale[1] >= 1 && scale[1] <= 1.5))
      throw new RangeError('Invalid Maker highlight scale')
    const tx = lerp(-100, 100, f(x + 1) / 2)
    const ty = lerp(100, -100, f(y + 1) / 2)
    function layer(highlight: number, motion?: HighlightScale): Transform {
      const width = motion ? f(sx * motion[0]) : sx
      const height = motion ? f(sy * motion[1]) : sy
      const dx = f(tx * ((motion ? horizontalPower : power) * gainX))
      const dy = f(ty * ((motion ? verticalPower : power) * gainY))
      return [f(1 + width), f(1 + height), f(dx - width / 2), f(f(dy + highlight) - height / 2)]
    }
    return { base: layer(0), upper: layer(up, scale), lower: layer(down, scale) }
  }
  return [eye(rates.left, spacing, shake?.[0]), eye(rates.right, -spacing, shake?.[1])] as const
}
