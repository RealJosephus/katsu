import type { Wardrobe } from '../formats/kk/wardrobeLinks'
import type { PrefabScene } from './unity'

type Group = 'objOpt01' | 'objOpt02' | 'objSleeves01' | 'objSleeves02' | 'objSleeves03'
export type GarmentTargets = Readonly<Record<Group, readonly (bigint | null)[] | null>>
type Clothes = Wardrobe['outfits'][number]['clothes']
export interface GarmentOptions {
  readonly parts: readonly Pick<Clothes['parts'][number], 'hideOpt' | 'sleevesType'>[]
  readonly hideBraOpt: readonly boolean[]
  readonly hideShortsOpt: readonly boolean[]
}

interface ObjectState {
  readonly writer: Group | null
  readonly activeSelf: boolean
  readonly activeInHierarchy: boolean
}

interface Activity {
  readonly nodes: ReadonlyMap<bigint, ObjectState>
  readonly parts: PrefabScene['parts']
  /** Reuse this instance. Groups not written by the next pass keep their state. */
  update(clothes: GarmentOptions, slot: number): Activity
}

type Writes = ReadonlyMap<bigint, { writer: Group; activeSelf: boolean }>

/** Apply KK's option and sleeve passes to one instance, in write order.
 * This is the activity of the chosen prefab before outfit-wide masking. */
export function evaluateGarmentOptions(
  scene: PrefabScene,
  targets: GarmentTargets,
  clothes: GarmentOptions,
  slot: number,
): Activity {
  return evaluate(scene, targets, clothes, slot, new Map())
}

export function garmentOptionWrites(
  targets: GarmentTargets,
  clothes: GarmentOptions,
  slot: number,
  previous?: Writes,
) {
  if (!Number.isInteger(slot) || slot < 0 || slot >= 9 || !clothes.parts[slot])
    throw new Error('Invalid garment slot')
  const garment = clothes.parts[slot]!
  const hide =
    slot === 2
      ? clothes.hideBraOpt
      : slot === 3
        ? clothes.hideShortsOpt
        : (garment.hideOpt ?? [false, false])
  if (hide.length !== 2 || typeof hide[0] !== 'boolean' || typeof hide[1] !== 'boolean')
    throw new Error('Invalid garment options at slot ' + slot)
  const writes = new Map(previous)
  function apply(writer: Group, activeSelf: boolean) {
    for (const id of targets[writer] ?? []) {
      if (id !== null) writes.set(id, { writer, activeSelf })
    }
  }
  apply('objOpt01', !hide[0])
  apply('objOpt02', !hide[1])
  if (slot === 0) {
    const type = garment.sleevesType ?? 0
    if (!Number.isInteger(type) || type < -0x80000000 || type > 0x7fffffff)
      throw new Error('Invalid sleeve selection')
    apply('objSleeves01', type === 0)
    apply('objSleeves02', type === 1)
    apply('objSleeves03', type === 2)
  }

  return writes
}

function evaluate(
  scene: PrefabScene,
  targets: GarmentTargets,
  clothes: GarmentOptions,
  slot: number,
  previous: Writes,
): Activity {
  const writes = garmentOptionWrites(targets, clothes, slot, previous)
  // The prefab traversal is parent first. A local write under a hidden
  // parent must still take effect when the parent becomes active again.
  const nodes = new Map<bigint, ObjectState>()
  const hierarchy = scene.hierarchy.nodes
  for (const node of hierarchy.values()) {
    const id = node.gameObjectId
    const write = writes.get(id)
    const activeSelf = write?.activeSelf ?? node.activeSelf
    const parent = node.parent === null ? null : hierarchy.get(node.parent)!.gameObjectId
    nodes.set(id, {
      writer: write?.writer ?? null,
      activeSelf,
      activeInHierarchy: activeSelf && (parent === null || nodes.get(parent)!.activeInHierarchy),
    })
  }
  const parts = scene.parts.filter(
    (p) => p.enabled && nodes.get(p.rig.gameObjectId)!.activeInHierarchy,
  )
  return { nodes, parts, update: (next, index) => evaluate(scene, targets, next, index, writes) }
}
