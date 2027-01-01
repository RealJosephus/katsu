import type { ShapeTable } from '../assets/makerCurves'
import type { MakerNode } from './makerPose'
import type { ShapeFactors, ShapeValues } from './shapeCurves'
import type { MakerBoneList } from './wardrobeBones'
import { makerBodyTracks } from './makerBodyTracks'
import { bindMakerBodyHits } from './makerBodyHits'
import { bindMakerBodyShape } from './makerBodyShape'
import { bindMakerSkirtShape } from './makerSkirtShape'
import { bindMakerBustShape, type MakerBustMask } from './makerBustShape'

/** Original high-poly body skeleton. Resolve the transforms before
 * attachments can introduce additional nodes with the same names. */
export interface MakerProportions {
  readonly body: MakerBoneList
  readonly sex: 0 | 1
  readonly bustMask?: MakerBustMask
}

const f = Math.fround

export function bindMakerProportions(
  nodes: readonly MakerNode[],
  table: ShapeTable,
  { body, sex, bustMask }: MakerProportions,
) {
  if (
    body.kind !== 'body' ||
    !Number.isInteger(body.nodeCount) ||
    body.nodeCount > nodes.length ||
    (sex !== 0 && sex !== 1)
  )
    throw new Error('Invalid Maker proportion source')
  function offset(name: string) {
    const index = body.nodes.get(name)
    if (index === undefined || index >= body.nodeCount || nodes[index]?.name !== name)
      throw new Error('Unmatched Maker proportion joint: ' + name)
    return index * 10
  }
  const height = offset('cf_n_height')
  const left = offset('cf_s_hand_L')
  const right = offset('cf_s_hand_R')
  const head = offset('cf_s_head')
  const neck = offset('cf_s_neck')
  const pelvis = offset('cf_d_kokan')
  const shoulderLeft = offset('cf_d_shoulder_L')
  const shoulderRight = offset('cf_d_shoulder_R')
  const targets = new Set([height, left, right, head, neck, pelvis, shoulderLeft, shoulderRight])
  const correction = sex === 0 ? f(0.91) : 1

  function track(name: string, channels: readonly (readonly [number, readonly number[]])[]) {
    const rows = table.bindings.filter((b) => b.name === name)
    if (
      rows.length !== channels.length ||
      channels.some(([control, axes]) => {
        const row = rows.find((b) => b.control === control)
        return (
          !row ||
          row.keys.length !== 225 ||
          row.axes.length !== axes.length ||
          axes.some((axis) => !row.axes.includes(axis))
        )
      })
    )
      throw new Error('Invalid Maker proportion track: ' + name)
  }
  track('cf_a_height', [[0, [6, 7, 8]]])
  track('cf_a_height_aid', [[0, [6, 7, 8]]])
  track('cf_a_head', [[1, [6, 7, 8]]])
  track('cf_a_neck', [
    [2, [6]],
    [3, [2, 8]],
  ])
  track('cf_a_dan', [[25, [2]]])
  const tracks = makerBodyTracks((name) => {
    const k = offset(name)
    if (targets.has(k)) throw new Error('Duplicate Maker proportion joint: ' + name)
    targets.add(k)
    return k
  }, track)
  const shape = bindMakerBodyShape(tracks)
  const hits = bindMakerBodyHits(tracks)
  const skirt = bindMakerSkirtShape(tracks)
  const bust = bindMakerBustShape(tracks, table, bustMask)

  return {
    targets,
    apply(factors: ShapeFactors, local: Float64Array, values: ShapeValues) {
      const size = factors.get('cf_a_height')!
      const aid = factors.get('cf_a_height_aid')!
      const skull = factors.get('cf_a_head')!
      const collar = factors.get('cf_a_neck')!
      // Height restrictions belong to the control that wrote the value.
      // Both stock and expanded controls use the resulting source tracks.
      // Round the source components and the final transform. Keep the
      // intermediate product at full precision until the sex correction.
      for (let axis = 6; axis <= 8; axis++) {
        const k = axis + 1
        const scale = f(aid[axis]!)
        local[height + k] = f(size[axis]!)
        local[left + k] = local[right + k] = scale
        local[head + k] = f(f(skull[axis]!) * scale * correction)
        local[neck + k] = axis === 7 ? 1 : f(f(collar[axis]!) * scale * correction)
      }
      local[head + 1] = f(skull[1]!)
      local[neck + 1] = 0
      local[neck + 2] = f(collar[2]!)
      local.set([0, 0, 0, 1], neck + 3)
      shape(factors, local)
      hits(factors, local)
      skirt(factors, local)
      bust(factors, local, values)

      // The high-poly controller restores these three axes after every
      // Animator evaluation, even when no shape control has changed.
      local[pelvis + 2] = f(factors.get('cf_a_dan')![2]!)
      local[shoulderLeft] = f(-0.01563369)
      local[shoulderRight] = f(0.01560147)
    },
  }
}
