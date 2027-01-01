import { accessoryRegistration } from '../formats/kk/wardrobeDetail'
import type { Wardrobe } from '../formats/kk/wardrobeLinks'
import { accessoryParent } from '../formats/kk/wardrobeParent'
import { makerEuler, type MakerNode } from './makerPose'
import type { PrefabScene } from './unity'
import type { assignWardrobeWeights } from './wardrobeBones'
import { localWardrobeGeometry } from './wardrobeGeometry'
import { extendWardrobePose } from './wardrobeImplants'

type Accessory = Wardrobe['outfits'][number]['accessory']['parts'][number]
type Movement = Readonly<Accessory['addMove'][number]>
type Assignment = ReturnType<typeof assignWardrobeWeights<bigint | null>>

export interface WardrobeMount {
  /** Number of transforms already in the character pose, including earlier garments. */
  readonly firstNode: number
  readonly bodyTop: number
  /** Mounted main top for sailor and jacket subparts. */
  readonly shirt?: number
  readonly accessory?: {
    readonly parentKey: string
    readonly addMove: readonly [Movement, Movement]
  }
  readonly references?: ReadonlyMap<number, number>
}

function attachment(
  category: number,
  columns: readonly string[],
  fields: readonly string[],
  host: WardrobeMount,
) {
  if (category >= 105 && category <= 112) return { parent: host.bodyTop, accessory: null }
  if ((category >= 200 && category <= 202) || (category >= 210 && category <= 212)) {
    if (host.shirt === undefined) throw new Error('Missing mounted top for wardrobe subpart')
    return { parent: host.shirt, accessory: null }
  }
  if (category < 121 || category > 130 || !host.accessory || !host.references)
    throw new Error('Missing accessory attachment inputs')
  const registration = accessoryRegistration(columns, fields)
  const key = host.accessory.parentKey || registration.parent
  const { reference, partsOfHead } = accessoryParent(key)
  // ChangeAccessoryParent only writes the coordinate key on successful
  // reparenting. The caller still recomputes partsOfHead on every load.
  const detached = key === 'none'
  const locked = !detached && registration.parent === '0'
  const target = reference === null || locked ? undefined : host.references.get(reference)
  const initial = registration.parent === 'null' && !detached ? host.bodyTop : null
  const status = detached
    ? 'detached'
    : locked
      ? 'locked'
      : target === undefined
        ? 'missing'
        : 'attached'
  return {
    parent: target ?? initial,
    accessory: {
      key,
      reference,
      partsOfHead,
      status,
      hideHair: registration.hideHair,
      resetMovement: registration.resetMovement,
    } as const,
  }
}

function movement(values: Movement, reset: boolean) {
  if (reset) return Float32Array.of(0, 0, 0, 0, 0, 0, 1, 1, 1, 1)
  if (
    values.length !== 3 ||
    values.some((v) => v.length !== 3 || !v.every((n) => Number.isFinite(Math.fround(n))))
  )
    throw new Error('Invalid accessory transform')
  const position = values[0]!.map((n) => Math.fround(n) * Math.fround(0.01))
  const angles = values[1]!
  const rotation = makerEuler(angles[0]!, angles[1]!, angles[2]!)
  return Float32Array.of(...position, ...rotation, ...values[2]!)
}

/** Mount a fresh instance. Transform identities stay local to the selected
 * prefab. Re-evaluating the pose follows the current character and shirt. */
export function mountWardrobe(
  scene: PrefabScene,
  category: number,
  columns: readonly string[],
  fields: readonly string[],
  host: WardrobeMount,
  assignment?: Assignment,
) {
  const { firstNode } = host
  const { parent, accessory } = attachment(category, columns, fields, host)
  const source = scene.hierarchy
  if (
    !Number.isSafeInteger(firstNode) ||
    firstNode < 0 ||
    firstNode + source.nodes.size > 0xffffffff ||
    (parent !== null && (!Number.isInteger(parent) || parent < 0 || parent >= firstNode))
  )
    throw new Error('Invalid wardrobe attachment index')
  if (source.roots.length !== 1) throw new Error('Expected one wardrobe root')
  const indices = new Map(assignment?.implants.indices)
  const nodes: MakerNode[] = assignment?.implants.nodes.slice() ?? []
  const moves: [bigint | null, bigint | null] = [null, null]
  for (const node of source.nodes.values()) {
    const { id, name, position, rotation, scale } = node
    if (assignment?.removed.has(id) || indices.has(id)) continue
    const anchor = node.parent === null ? (parent ?? -1) : indices.get(node.parent)
    if (anchor === undefined) throw new Error('Missing wardrobe parent at ' + name)
    let local = Float32Array.of(...position, ...rotation, ...scale)
    // FindLoop visits inactive children in Transform order. The root has
    // already been renamed to the slot before either lookup.
    if (accessory && node.parent !== null && (name === 'N_move' || name === 'N_move2')) {
      const i = name === 'N_move' ? 0 : 1
      if (moves[i] === null) {
        moves[i] = id
        local = movement(host.accessory!.addMove[i], accessory.resetMovement)
      }
    }
    indices.set(id, firstNode + nodes.length)
    nodes.push({ name, parent: anchor, local })
  }
  const root = indices.get(source.roots[0]!)
  if (root === undefined) throw new Error('Missing wardrobe root after assignment')
  function pose(base: readonly Float64Array[]) {
    const world = extendWardrobePose(base, firstNode, nodes)
    const source = new Map<bigint, Float64Array>()
    for (const [id, i] of indices) source.set(id, world[i]!)
    return { world, source }
  }
  const parts = new Map(
    (assignment?.retained ?? scene.parts).map((part) => [part.rig.rendererId, part]),
  )
  const inputs = new Map<bigint, ReturnType<typeof localWardrobeGeometry>>()
  function skin(renderer: bigint) {
    const part = parts.get(renderer)
    if (!part) throw new Error('Missing mounted wardrobe renderer ' + renderer)
    const current = inputs.get(renderer)
    if (current) return current
    const input = assignment?.assigned.get(renderer)?.skin() ?? localWardrobeGeometry(part, indices)
    inputs.set(renderer, input)
    return input
  }
  return { firstNode, root, parent, accessory, moves, nodes, indices, pose, skin }
}
