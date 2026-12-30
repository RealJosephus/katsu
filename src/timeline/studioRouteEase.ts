const f = Math.fround
const pi = f(Math.PI)
const back = f(1.70158)

function bounce(x: number) {
  if (x < f(4 / 11)) return f(7.5625 * x * x)
  if (x < f(8 / 11)) return f(7.5625 * f(x - f(6 / 11)) ** 2 + 0.75)
  if (x < 10 / 11) return f(7.5625 * f(x - f(9 / 11)) ** 2 + 0.9375)
  return f(7.5625 * f(x - f(21 / 22)) ** 2 + 0.984375)
}

function elastic(x: number, inward: boolean) {
  const period = f(0.3)
  const angle = f(((f(x) - period / 4) * (2 * pi)) / period)
  return f(2 ** f((inward ? 10 : -10) * x)) * f(Math.sin(angle))
}

/** Native easing before the path clamps its parameter. In particular the
 * exponential curves do not snap to both endpoints, and back can overshoot. */
export function studioRouteEase(type: number, fraction: number): number {
  if (!Number.isInteger(type) || type < 0 || type > 31)
    throw new RangeError('Unknown Studio easing ' + type)
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1)
    throw new RangeError('Invalid Studio route progress')
  const t = f(fraction)
  if (type < 12) {
    const degree = 2 + Math.floor(type / 3)
    const mode = type % 3
    if (mode === 0) return f(t ** degree)
    if (mode === 1) return degree === 2 ? f(t * (2 - t)) : f(1 - f(1 - t) ** degree)
    if (t < 0.5) return f((2 * t) ** degree / 2)
    if (degree === 2) {
      const x = 2 * t - 1
      return f((1 - x * (x - 2)) / 2)
    }
    return f((2 - (2 - 2 * t) ** degree) / 2)
  }
  const centered = f(t - 1)
  switch (type) {
    case 12:
      return f(1 - f(Math.cos(f((t * pi) / 2))))
    case 13:
      return f(Math.sin(f((t * pi) / 2)))
    case 14:
      return f(1 - f(Math.cos(f(t * pi)))) / 2
    case 15:
      return f(2 ** f(10 * (t - 1)))
    case 16:
      return f(1 - f(2 ** f(-10 * t)))
    case 17: {
      const x = 2 * t - 1
      const y = f(2 ** f(-10 * Math.abs(x)))
      return x < 0 ? y / 2 : f(2 - y) / 2
    }
    case 18:
      return f(1 - arc(t))
    case 19:
      return arc(centered)
    case 20:
      return t < 0.5 ? f(1 - arc(2 * t)) / 2 : f(1 + arc(2 * centered)) / 2
    case 21:
      return t
    case 22: {
      const phase = f(t * pi * (f(0.2) + 2.5 * t ** 3))
      const rest = f(1 - t)
      const wave = f(Math.sin(phase)) * f(rest ** f(2.2))
      return f((wave + t) * (1 + f(1.2) * (1 - t)))
    }
    case 23:
      return f(1 - bounce(f(1 - t)))
    case 24:
      return bounce(t)
    case 25:
      return t < 0.5 ? f(1 - bounce(f(1 - 2 * t))) / 2 : f(1 + bounce(2 * t - 1)) / 2
    case 26:
      return f(overshoot(t, -back))
    case 27:
      return f(1 + overshoot(centered, back))
    case 28: {
      const amount = f(back * f(1.525))
      return t < 0.5 ? f(overshoot(2 * t, -amount) / 2) : f(2 + overshoot(2 * centered, amount)) / 2
    }
    case 29:
      return t === 0 || t === 1 ? t : f(-elastic(t - 1, true))
    case 30:
      return t === 0 || t === 1 ? t : f(1 + elastic(t, false))
    default: {
      if (t === 0 || t === 1) return t
      const x = 2 * t - 1
      return x < 0 ? f(-elastic(x, true) / 2) : f(1 + elastic(x, false) / 2)
    }
  }
}

function arc(x: number) {
  return f(Math.sqrt(f(1 - x * x)))
}

function overshoot(x: number, amount: number) {
  return x * x * ((Math.abs(amount) + 1) * x + amount)
}
