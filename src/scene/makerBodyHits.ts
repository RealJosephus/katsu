import type { ShapeFactors } from './shapeCurves'
import { setBodyScale, type MakerBodyTracks } from './makerBodyTracks'

const f = Math.fround

/** Body hit volumes have their own tracks and axis inheritance. The waist
 * and upper spine each use a single transform despite the side suffix. */
export function bindMakerBodyHits({ joint, source }: MakerBodyTracks) {
  const waist = joint('cf_hit_waist_L')
  const abdomen = joint('cf_hit_berry')
  const ribs = joint('cf_hit_spine02_L')
  const spine = joint('cf_hit_spine01')
  const sides = (['L', 'R'] as const).map((side) => ({
    sign: side === 'L' ? 1 : -1,
    hip: joint('cf_hit_siri_' + side),
    shoulder: joint('cf_hit_shoulder_' + side),
    arm: joint('cf_hit_arm_' + side),
  }))

  const hipDepth = source('hit_siri_shape1', [25, [0, 2, 6, 7, 8]])
  const hipWidth = source('hit_siri_shape2', [24, [0, 1]])
  const hipShape = source('hit_siri_shape3', [26, [0, 2, 6, 7, 8]], [27, [1]])
  const hipThigh = source('hit_siri_shape4', [29, [0, 1, 6, 7, 8]])
  const hipSpread = source('hit_siri_shape5', [28, [0]])
  const hipWaist = source('hit_siri_shape6', [23, [2, 6, 7, 8]])
  const waistWidth = source('hit_waist_shape1', [22, [0, 1, 2, 6, 7, 8]])
  const waistDepth = source('hit_waist_shape2', [23, [0, 1, 2, 6, 7, 8]])
  const waistBelly = source('hit_waist_shape3', [21, [0, 1, 2, 6, 7, 8]])
  const spineHeight = source('hit_spinety_shape', [20, [1]])
  const waistUpperWidth = source('hit_waist_shape4', [18, [0, 1, 6, 7, 8]])
  const waistUpperDepth = source('hit_waist_shape5', [19, [0, 1, 6, 7, 8]])
  const bellyShape = source('hit_berry_shape', [21, [0, 1, 2, 6, 7, 8]])
  const bellyUpper = source('hit_berry_shape2', [19, [1, 2, 6, 7, 8]])
  const bellyLower = source('hit_berry_shape3', [23, [1, 2, 6, 7, 8]])
  const ribsWidth = source('hit_spine02_shape1', [16, [0, 1]])
  const ribsDepth = source('hit_spine02_shape2', [17, [0, 1, 6, 7, 8]])
  const ribsBelly = source('hit_spine02_shape3', [21, [0, 1, 2, 6, 7, 8]])
  const shoulderWidth = source('hit_shoulder_shape1', [14, [0, 1, 2, 6, 7, 8]])
  const shoulderDepth = source('hit_shoulder_shape2', [15, [0, 1, 2, 6, 7, 8]])
  const shoulderShape = source('hit_shoulder_shape3', [37, [0, 1]])
  const armUpper = source('hit_arm_shape2', [39, [7]], [40, [8]])
  const armShoulder = source('hit_arm_shape3', [37, [7]], [38, [8]])
  const armLower = source('hit_arm_shape4', [41, [7]], [42, [8]])
  const spineDepth = source('hit_spine01_shape1', [19, [2, 6, 7, 8]])
  const spineBelly = source('hit_spine01_shape2', [21, [2, 6, 7, 8]])

  return (factors: ShapeFactors, out: Float64Array) => {
    const aid = factors.get('cf_a_height_aid')!
    const x = f(aid[6]!),
      y = f(aid[7]!),
      z = f(aid[8]!)
    const height = spineHeight(factors).y
    const width = waistWidth(factors),
      depth = waistDepth(factors),
      belly = waistBelly(factors)
    const top = waistUpperWidth(factors),
      back = waistUpperDepth(factors)
    out[waist + 1] = f(width.y + depth.y + belly.y + height + top.y + back.y)
    out[waist + 2] = f(depth.z + belly.z)
    const radius = width.sx * depth.sx
    setBodyScale(
      out,
      waist,
      radius * x * belly.sx * back.sx * top.sx,
      radius * y * belly.sy * back.sy * top.sy,
      radius * z * belly.sz * back.sz * top.sz,
    )

    const mid = bellyShape(factors),
      upper = bellyUpper(factors),
      lower = bellyLower(factors)
    out[abdomen] = mid.x
    out[abdomen + 1] = f(mid.y + 2 * height + upper.y + lower.y)
    out[abdomen + 2] = f(mid.z + upper.z + lower.z)
    setBodyScale(
      out,
      abdomen,
      mid.sx * upper.sx * x * lower.sx,
      mid.sy * upper.sy * y * lower.sy,
      mid.sz * upper.sz * z * lower.sz,
    )
    const rib = ribsDepth(factors),
      front = ribsBelly(factors)
    out[ribs + 1] = f(ribsWidth(factors).y + rib.y + front.y)
    out[ribs + 2] = front.z
    setBodyScale(out, ribs, rib.sx * front.sx * x, rib.sy * front.sy * y, rib.sz * front.sz * z)
    const a = spineDepth(factors),
      b = spineBelly(factors)
    out[spine + 2] = f(a.z + b.z)
    setBodyScale(out, spine, a.sx * b.sx * x, a.sy * b.sy * y, a.sz * b.sz * z)

    const hip = hipShape(factors),
      base = hipDepth(factors),
      thigh = hipThigh(factors),
      belt = hipWaist(factors)
    const hipX = base.x + hipWidth(factors).x + hip.x + thigh.x + hipSpread(factors).x + belt.x
    const chest = shoulderWidth(factors),
      side = shoulderDepth(factors),
      cap = shoulderShape(factors)
    const arm = armUpper(factors),
      root = armShoulder(factors),
      end = armLower(factors)
    for (const target of sides) {
      out[target.hip] = f(target.sign * hipX)
      out[target.hip + 1] = f(hip.y + thigh.y + belt.y)
      out[target.hip + 2] = f(base.z + hip.z + belt.z)
      // The belt applies its X radius uniformly to the hip volume.
      setBodyScale(
        out,
        target.hip,
        base.sx * hip.sx * thigh.sx * x * belt.sx,
        base.sy * hip.sy * thigh.sy * y * belt.sx,
        base.sz * hip.sz * thigh.sz * z * belt.sx,
      )
      out[target.shoulder] = f(target.sign * (chest.x + side.x + cap.x))
      out[target.shoulder + 1] = f(chest.y + side.y + cap.y)
      out[target.shoulder + 2] = f(chest.z + side.z)
      setBodyScale(
        out,
        target.shoulder,
        chest.sx * side.sx * cap.sx * x,
        chest.sy * side.sy * cap.sy * y,
        chest.sz * side.sz * cap.sz * z,
      )
      setBodyScale(out, target.arm, 1, arm.sy * root.sy * end.sy * x, arm.sz * root.sz * end.sz * x)
    }
  }
}
