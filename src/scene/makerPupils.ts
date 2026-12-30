import { pupilKeys, type PupilKey } from '../formats/kk/labels'

type Transform = readonly [number, number, number, number]
export interface PupilTransforms {
  readonly base: Transform
  readonly upper: Transform
  readonly lower: Transform
}

export interface EyeRates {
  readonly left: number
  readonly right: number
  readonly vertical: number
}

const f = Math.fround
function lerp(from: number, to: number, amount: number) {
  return f(f(from) + f(f(f(to) - f(from)) * Math.min(1, Math.max(0, f(amount)))))
}

/** EyeLookMaterialControll consumes the last completed look update. Extended
 * card values survive editing, but the material's own interpolations saturate. */
export function makerPupils(values: Readonly<Record<PupilKey, number>>, rates: EyeRates) {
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
  const gainX = f(f(0.001) * lerp(1, 5, sx))
  const gainY = f(f(0.001) * lerp(1, 5, sy))

  function eye(horizontal: number, offset: number): PupilTransforms {
    let x = f(f(horizontal) + offset)
    let y = f(f(rates.vertical) + height)
    const length = f(Math.sqrt(f(f(x * x) + f(y * y))))
    if (length > 1) {
      x = f(x / length)
      y = f(y / length)
    }
    const dx = f(lerp(-100, 100, f(x + 1) / 2) * gainX)
    const dy = f(lerp(100, -100, f(y + 1) / 2) * gainY)
    function layer(highlight: number): Transform {
      return [f(1 + sx), f(1 + sy), f(dx - sx / 2), f(f(dy + highlight) - sy / 2)]
    }
    return { base: layer(0), upper: layer(up), lower: layer(down) }
  }
  return [eye(rates.left, spacing), eye(rates.right, -spacing)] as const
}
