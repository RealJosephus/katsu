import type { ShapeFactors } from './shapeCurves'
import { makerEuler } from './makerRotation'
import { setBodyScale, type MakerBodyTracks } from './makerBodyTracks'

const f = Math.fround

/** Bind both sides independently. Only the lateral axes indicated by
 * the controller are mirrored. The two sides can use different factors. */
export function bindMakerBustShape({ joint, source }: MakerBodyTracks) {
  const height = source('bust_ty', [5, [1, 2]])
  const upper = source('bust00_aid03_sz', [15, [2]])
  const lower = source('bust00_aid02_sz', [17, [2]])
  const tilt = source('bust_rx', [8, [2, 3]])
  const rootSize = source('bust01_size', [4, [1, 2, 3, 4, 6, 7, 8]])
  const middleSize = source('bust02_size', [4, [1, 2, 3, 6, 7, 8]])
  const projection = source('bust_tz', [9, [2, 6, 7, 8]])
  const endSize = source('bust03_size', [4, [1, 2, 3, 6, 7, 8]])
  const rootShape = source('bust01_shape1', [10, [0, 2, 4, 6, 7]])
  const middleShape = source('bust02_shape1', [10, [0, 2, 4, 6, 7, 8]])
  const endShape = source('bust03_shape1', [10, [2, 6, 7, 8]])
  const volume = source('hit_bust_shape1', [4, [0, 1, 2, 6, 7, 8]])
  const radius = source('hit_bust_shape2', [9, [2, 6, 7, 8]])
  const baseShape = source('bnip01', [11, [0, 2, 6, 7, 8]])
  const baseSize = source('bnip01_size', [4, [2, 6, 7, 8]])
  const baseDrive = source('d_bnip01_size', [4, [6, 7, 8]])
  const tipSize = source('bnip02_size', [4, [2]], [12, [7, 8]])
  const ringSize = source('bnip015_size', [4, [2, 6]], [11, [7, 8]])
  const tipShape = source('bnip02', [13, [2, 6, 7, 8]])
  const stand = source('bnipacc_stand', [13, [2]])
  const attachment = source('bnipacc_size', [4, [6, 7, 8]])
  const leftYaw = source('bust_L_ry', [6, [2, 4]])
  const rightYaw = source('bust_R_ry', [6, [4]])
  function bind(side: 'L' | 'R') {
    const left = side === 'L',
      sign = left ? 1 : -1
    const slot = (part: string) => joint('cf_' + part + '_' + side)
    const yaw = left ? leftYaw : rightYaw
    const lateral = source('bust_' + side + '_tx', [7, [0]])
    const base = slot('s_bust00'),
      root = slot('d_bust01'),
      middle = slot('d_bust02'),
      end = slot('d_bust03')
    const first = slot('s_bust01'),
      second = slot('s_bust02'),
      third = slot('s_bust03')
    const hit = slot('hit_bust02'),
      drive = slot('d_bnip01'),
      scale = slot('s_bnip01')
    const outer = slot('s_bnip025'),
      inner = slot('s_bnip015'),
      tip = slot('s_bnip02'),
      accessory = slot('s_bnipacc')
    return (factors: ShapeFactors, out: Float64Array) => {
      const offset = height(factors),
        pitch = tilt(factors),
        angle = yaw(factors)
      const a = rootSize(factors),
        b = middleSize(factors),
        c = endSize(factors),
        depth = projection(factors)
      out[base + 1] = offset.y
      out[base + 2] = f(
        upper(factors).z + lower(factors).z + leftYaw(factors).z + offset.z + pitch.z,
      )
      out.set(makerEuler(pitch.rx, 0, 0), base + 3)
      out[root] = lateral(factors).x
      out[root + 1] = a.y
      out[root + 2] = a.z
      out.set(makerEuler(a.rx, f(angle.ry + sign * a.ry), 0), root + 3)
      setBodyScale(out, root, a.sx, a.sy, a.sz)
      out[middle + 1] = b.y
      out[middle + 2] = f(b.z + depth.z)
      out.set(makerEuler(b.rx, 0, 0), middle + 3)
      setBodyScale(out, middle, b.sx, b.sy, b.sz)
      out[end + 1] = c.y
      out[end + 2] = f(c.z + depth.z / 2)
      out.set(makerEuler(c.rx, 0, 0), end + 3)
      setBodyScale(out, end, c.sx, c.sy, c.sz)

      const firstShape = rootShape(factors),
        secondShape = middleShape(factors),
        thirdShape = endShape(factors)
      out[first] = sign * firstShape.x
      out[first + 1] = firstShape.y
      out[first + 2] = firstShape.z
      out.set(makerEuler(firstShape.rx, sign * firstShape.ry, 0), first + 3)
      setBodyScale(out, first, firstShape.sx, firstShape.sy, depth.sz)
      out[second] = sign * secondShape.x
      out[second + 1] = secondShape.y
      out[second + 2] = secondShape.z
      out.set(makerEuler(secondShape.rx, sign * secondShape.ry, 0), second + 3)
      setBodyScale(
        out,
        second,
        secondShape.sx * depth.sx,
        secondShape.sy * depth.sy,
        secondShape.sz,
      )
      out[third + 1] = thirdShape.y
      out[third + 2] = thirdShape.z
      out.set(makerEuler(thirdShape.rx, 0, 0), third + 3)
      setBodyScale(out, third, thirdShape.sx * depth.sx, thirdShape.sy * depth.sy, 1)
      const collider = volume(factors),
        size = radius(factors)
      out[hit] = sign * collider.x
      out[hit + 1] = collider.y
      out[hit + 2] = f(collider.z + size.z)
      setBodyScale(out, hit, collider.sx * size.sx, collider.sy * size.sx, collider.sz * size.sx)

      const start = baseShape(factors),
        extra = baseSize(factors),
        baseScale = baseDrive(factors)
      const tipScale = tipSize(factors),
        ring = ringSize(factors),
        point = tipShape(factors)
      const mount = stand(factors),
        item = attachment(factors)
      out[drive + 2] = f(start.z + extra.z)
      setBodyScale(out, drive, baseScale.sx, baseScale.sx, baseScale.sz)
      const shift = start.z - f(0.01)
      out[scale + 2] = f(-shift * f(1.2))
      setBodyScale(out, scale, start.sx * extra.sx, start.sy * extra.sy, start.sz * extra.sz)
      setBodyScale(
        out,
        outer,
        (1 / start.sx) * (tipScale.sx * f(1.2)),
        (1 / start.sy) * (tipScale.sy * f(1.2)),
        1 / start.sz,
      )
      out[inner + 2] = f(f(0.0025) + ring.z - shift)
      const width = f(0.1) + ring.sy * ring.sx
      setBodyScale(out, inner, width, width, f(0.1) + ring.sz * ring.sx)
      out[tip + 2] = f(f(0.004) + point.z + start.x + tipScale.z)
      setBodyScale(out, tip, point.sx * tipScale.sx, point.sy * tipScale.sy, point.sz * tipScale.sz)
      out[accessory + 2] = mount.z
      setBodyScale(
        out,
        accessory,
        (mount.sx / point.sx / tipScale.sx) * item.sx,
        (mount.sy / point.sy / tipScale.sy) * item.sy,
        (mount.sz / point.sz / tipScale.sz) * item.sz,
      )
    }
  }
  return [bind('L'), bind('R')] as const
}
