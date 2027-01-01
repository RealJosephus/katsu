import type { ShapeFactors } from './shapeCurves'
import { makerEuler } from './makerRotation'
import { setBodyScale, type MakerBodyTracks } from './makerBodyTracks'

const f = Math.fround

/** High-poly body shape targets. Only the marked axes are owned by the
 * shape controller. Other local components retain the animated pose. */
export function bindMakerBodyShape({ joint, source }: MakerBodyTracks) {
  const chest = joint('cf_s_spine03')
  const ribs = joint('cf_s_spine02')
  const abdomen = joint('cf_s_spine01')
  const waist = joint('cf_s_waist01')
  const pelvis = joint('cf_s_waist02')

  const chestShape = source('spine03', [14, [6]], [15, [8]])
  const ribShape = source('spine02', [16, [6]], [17, [2, 8]])
  const ribDepth = source('spine02_aid_berry', [21, [2, 8]])
  const abdomenShape = source('spine01', [18, [6]], [19, [2, 8]], [20, [1]])
  const bellyShape = source('berry', [21, [1, 2, 3, 6, 7, 8]])
  const waistShape = source('waist01', [22, [6]], [23, [2, 8]])
  const pelvisShape = source('waist02', [24, [6]], [25, [2, 8]])
  const hipShape = source('siri', [26, [2, 6, 7, 8]], [27, [1, 3]])

  const shoulderShape = source('shoulder', [37, [1, 6, 7]], [38, [8]])
  const armShape = source('arm02', [39, [1, 7]], [40, [2, 8]])
  const elbowStart = source('arm03_blend01', [39, [7]], [40, [8]])
  const elbowEnd = source('arm03_blend02', [39, [7]], [40, [8]])
  const forearmShape = source('farm01', [41, [7]], [42, [8]])
  const wristStart = source('farm02_blend01', [41, [7]], [42, [8]])
  const wristEnd = source('farm02_blend03', [43, [7, 8]])
  const wristShape = source('farm03', [43, [7, 8]])
  const ankleShape = source('leg03', [35, [6]], [36, [8]])

  const sides = (['L', 'R'] as const).map((side) => {
    const slot = (name: string) => joint('cf_s_' + name + '_' + side)
    return {
      sign: side === 'L' ? 1 : -1,
      shoulder: slot('shoulder02'),
      upperArm: slot('arm01'),
      arm: slot('arm02'),
      elbow: slot('arm03'),
      forearm: slot('forearm01'),
      lowerArm: slot('forearm02'),
      wrist: slot('wrist'),
      hip: slot('siri'),
      thigh: slot('thigh01'),
      midThigh: slot('thigh02'),
      lowerThigh: slot('thigh03'),
      shin: slot('leg01'),
      calf: slot('leg02'),
      ankle: slot('leg03'),
      shoulderAid: source('shoulder_' + side + '_aid03', [14, [0]], [15, [8]]),
      armAid: source('arm_' + side + '_aid03', [14, [0]], [15, [8]]),
      thighShape: source('thigh01_' + side, [28, [0, 5, 6]], [29, [2, 3, 8]]),
      thighAid: source('thigh01_' + side + '_aid', [24, [0, 6]], [25, [8]]),
      thighStart: source('thigh02_' + side + '_blend01', [28, [0, 6]], [29, [2, 8]]),
      thighEnd: source('thigh02_' + side + '_blend03', [30, [0, 6]], [31, [2, 8]]),
      lowerShape: source('thigh03_' + side, [30, [0, 5, 6]], [31, [2, 3, 8]]),
      shinShape: source('leg01_' + side, [32, [0, 6]], [33, [2, 8]]),
      calfShape: source('leg02_' + side, [34, [1, 2, 6, 8]]),
    }
  })

  return (factors: ShapeFactors, out: Float64Array) => {
    function rotate(k: number, x = 0, z = 0) {
      out.set(makerEuler(x, 0, z), k + 3)
    }
    const aid = factors.get('cf_a_height_aid')!
    const x = f(aid[6]!),
      y = f(aid[7]!),
      z = f(aid[8]!)
    const upper = chestShape(factors),
      middle = ribShape(factors),
      depth = ribDepth(factors)
    const lower = abdomenShape(factors),
      belly = bellyShape(factors)
    const belt = waistShape(factors),
      base = pelvisShape(factors)
    out[chest + 2] = upper.z
    rotate(chest)
    setBodyScale(out, chest, upper.sx * x, 1, upper.sz * z)
    out[ribs + 2] = f(middle.z + depth.z)
    setBodyScale(out, ribs, middle.sx * x, 1, middle.sz * z * depth.sz)
    out[abdomen + 1] = f(lower.y + belly.y)
    out[abdomen + 2] = f(lower.z + belly.z)
    rotate(abdomen, belly.rx)
    setBodyScale(out, abdomen, lower.sx * x * belly.sx, belly.sy, lower.sz * z * belly.sz)
    out[waist + 1] = belly.y
    out[waist + 2] = f(belt.z + belly.z)
    rotate(waist, belly.rx)
    setBodyScale(out, waist, belt.sx * x * belly.sx, belly.sy, belt.sz * z * belly.sz)
    out[pelvis + 2] = base.z
    setBodyScale(out, pelvis, base.sx * x, 1, base.sz * z)

    const shoulder = shoulderShape(factors),
      arm = armShape(factors)
    const elbowA = elbowStart(factors),
      elbowB = elbowEnd(factors)
    const forearm = forearmShape(factors),
      wrist = wristShape(factors)
    const wristA = wristStart(factors),
      wristB = wristEnd(factors)
    const hip = hipShape(factors),
      ankle = ankleShape(factors)
    for (const side of sides) {
      const offset = side.shoulderAid(factors),
        sleeve = side.armAid(factors)
      out[side.shoulder] = f(offset.x + side.sign * shoulder.x)
      out[side.shoulder + 1] = shoulder.y
      out[side.shoulder + 2] = 0
      setBodyScale(out, side.shoulder, shoulder.sx, shoulder.sy * y, shoulder.sz * offset.sz * z)
      out[side.upperArm] = sleeve.x
      out[side.upperArm + 1] = shoulder.y
      setBodyScale(out, side.upperArm, 1, shoulder.sy * y, shoulder.sz * sleeve.sz * z)
      out[side.arm + 1] = arm.y
      out[side.arm + 2] = arm.z
      setBodyScale(out, side.arm, 1, arm.sy * y, arm.sz * z)
      out[side.elbow + 1] = 0
      setBodyScale(out, side.elbow, 1, elbowA.sy * elbowB.sy * y, elbowA.sz * elbowB.sz * z)
      out[side.forearm + 1] = 0
      setBodyScale(out, side.forearm, 1, forearm.sy * y, forearm.sz * z)
      rotate(side.lowerArm)
      setBodyScale(out, side.lowerArm, 1, wristA.sy * wristB.sy * y, wristA.sz * wristB.sz * z)
      setBodyScale(out, side.wrist, 1, wrist.sy * y, wrist.sz * z)

      // The hips inherit half of the deviation from neutral on each
      // contributing waist track. Height compensation is absent here.
      out[side.hip] = 0
      out[side.hip + 1] = hip.y
      out[side.hip + 2] = f(hip.z + base.z * f(0.3))
      rotate(side.hip, hip.rx)
      setBodyScale(
        out,
        side.hip,
        hip.sx + (base.sx - 1) * 0.5,
        hip.sy,
        hip.sz + (base.sz - 1) * 0.5 + (belt.sz - 1) * 0.5,
      )

      const thigh = side.thighShape(factors),
        extra = side.thighAid(factors)
      const start = side.thighStart(factors),
        end = side.thighEnd(factors)
      const knee = side.lowerShape(factors),
        shin = side.shinShape(factors),
        calf = side.calfShape(factors)
      out[side.thigh] = f(thigh.x + extra.x)
      out[side.thigh + 2] = thigh.z
      rotate(side.thigh, thigh.rx, thigh.rz)
      setBodyScale(out, side.thigh, thigh.sx * extra.sx * x, 1, thigh.sz * extra.sz * z)
      out[side.midThigh] = f(start.x + end.x)
      out[side.midThigh + 2] = f(start.z + end.z)
      setBodyScale(out, side.midThigh, start.sx * end.sx * x, 1, start.sz * end.sz * z)
      out[side.lowerThigh] = knee.x
      out[side.lowerThigh + 2] = knee.z
      rotate(side.lowerThigh, knee.rx, knee.rz)
      setBodyScale(out, side.lowerThigh, knee.sx * x, 1, knee.sz * z)
      out[side.shin] = shin.x
      out[side.shin + 2] = shin.z
      setBodyScale(out, side.shin, shin.sx * x, 1, shin.sz * z)
      out[side.calf + 1] = calf.y
      out[side.calf + 2] = calf.z
      setBodyScale(out, side.calf, calf.sx * x, 1, calf.sz * z)
      setBodyScale(out, side.ankle, ankle.sx, 1, ankle.sz)
    }
  }
}
