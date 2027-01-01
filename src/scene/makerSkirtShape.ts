import type { ShapeFactors } from './shapeCurves'
import { setBodyScale, type MakerBodyTracks } from './makerBodyTracks'
import { makerEuler } from './makerRotation'

const f = Math.fround
const signed = (angle: number) => (angle > 180 ? f(angle - 360) : angle)

/** Eight anchors in order around the hips, starting at the front. The
 * shared waist rows are composed by the sampler in document write order. */
export function bindMakerSkirtShape({ joint, source }: MakerBodyTracks) {
  const top = joint('cf_d_sk_top')
  const front = source('sk_berry', [21, [0, 2]])
  const rear = source('sk_siri', [26, [0, 2]], [27, [3]])
  const width = source('sk_thigh01_sx', [28, [3]])
  const depth = source('sk_thigh01_sz', [29, [3]])
  const anchors = Array.from({ length: 8 }, (_, i) => {
    const name = 'sk_0' + i
    const primary = name + '_00',
      secondary = name + '_01'
    const center = i === 0 || i === 4
    const side = i === 2 || i === 6
    return {
      offset: joint('cf_d_' + primary),
      waist: center
        ? source(primary, [23, [2, 3, 4, 5]])
        : side
          ? source(primary, [22, [0, 2, 3, 4, 5]])
          : source(primary, [22, [0, 2, 3, 4, 5]], [23, [2, 3, 4, 5]]),
      hip: center
        ? source(secondary, [25, [2, 5]])
        : side
          ? source(secondary, [24, [0, 3]])
          : source(secondary, [24, [0, 3]], [25, [2, 5]]),
    }
  })

  return (factors: ShapeFactors, out: Float64Array) => {
    const aid = factors.get('cf_a_height_aid')!
    setBodyScale(out, top, aid[6]!, aid[7]!, aid[8]!)
    const belly = front(factors),
      seat = rear(factors)
    const lateral = signed(width(factors).rx)
    const sagittal = signed(depth(factors).rx)
    const blend = f(0.6)
    for (const [i, anchor] of anchors.entries()) {
      const { offset } = anchor
      const waist = anchor.waist(factors),
        hip = anchor.hip(factors)
      let x = waist.x + hip.x
      let z = waist.z + hip.z
      let tilt = waist.rx + hip.rx + hip.rz
      // Diagonal anchors combine both thigh angles independently.
      if (i % 2 === 1) tilt = tilt + sagittal * blend + lateral * blend
      else tilt += i === 2 || i === 6 ? lateral : sagittal
      if (i === 7 || i <= 1) {
        z += belly.z
        if (i !== 0) x += i === 1 ? -belly.x * 0.5 : belly.x * 0.5
      } else if (i === 2 || i === 6) {
        x += (i === 2 ? 1 : -1) * (seat.x * 0.5 - belly.x)
      } else {
        z += seat.z
        tilt += seat.rx
        if (i !== 4) x += i === 3 ? seat.x : -seat.x
      }
      out[offset] = f(x)
      out[offset + 2] = f(z)
      out.set(makerEuler(f(tilt), waist.ry, waist.rz), offset + 3)
    }
  }
}
