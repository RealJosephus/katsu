import type { PrefabLine } from '../assets/lineRenderer'
import type { GarmentRegistration } from '../formats/kk/wardrobeGarment'
import { garmentOptionWrites, type GarmentOptions, type GarmentTargets } from './garmentOptions'
import type { PrefabScene } from './unity'
import type { mountWardrobe } from './wardrobeMount'

interface LayerNode {
  readonly id: bigint
  readonly parent: bigint | null
  readonly activeSelf: boolean
  readonly implanted: boolean
}

interface Activity {
  readonly activeSelf: boolean
  readonly activeInHierarchy: boolean
}

export type WardrobeActivity = ReturnType<WardrobeLayer['evaluate']>
export type WardrobeLayer = ReturnType<typeof wardrobeLayer>

/** Collect FindAssist names once, in Transform traversal order. References
 * and option pointers are local to this instance, even for repeated assets. */
export function wardrobeLayer(
  scene: PrefabScene & { readonly lines?: readonly PrefabLine[] },
  mount: ReturnType<typeof mountWardrobe>,
  garment: GarmentRegistration | null,
  targets?: GarmentTargets,
) {
  const { indices, accessory, root } = mount
  if (!!garment === !!accessory) throw new Error('Expected one mounted wardrobe layer')
  const hierarchy = scene.hierarchy.nodes
  const rootId = hierarchy.get(scene.hierarchy.roots[0]!)!.gameObjectId
  const nodes: LayerNode[] = []
  const names = new Map<string, bigint>()
  const parents = new Map<number, bigint>()
  // Implants precede the prefab root in the mounted pose. They inherit
  // activity from the skeleton, outside the clothing object's local tree.
  for (const [id, i] of indices) {
    const node = hierarchy.get(id)!
    const parent = parents.get(mount.nodes[i - mount.firstNode]!.parent) ?? null
    const implanted = i < root
    nodes.push({ id: node.gameObjectId, parent, activeSelf: node.activeSelf, implanted })
    parents.set(i, node.gameObjectId)
    if (i > root && !names.has(node.name)) names.set(node.name, node.gameObjectId)
  }
  const parts = scene.parts.filter((p) => indices.has(p.rig.transformId))
  const lines = scene.lines?.filter((p) => indices.has(p.rig.transformId)) ?? []
  function renderer(name: string) {
    const owner = names.get(name)
    if (owner === undefined) return null
    // GetComponent<Renderer> takes the first component on this object,
    // including disabled renderers. It does not search the descendants.
    const renderers = [...parts, ...lines].filter((r) => r.rig.gameObjectId === owner)
    if (!renderers.length) return null
    const node = hierarchy.get(renderers[0]!.rig.transformId)!
    for (const component of node.components) {
      if (!component) continue
      const selected = renderers.find((r) => r.rig.rendererId === component.pathId)
      if (selected) return selected
    }
    return null
  }
  function evaluate(
    active: boolean,
    layers: Readonly<Record<string, boolean>>,
    ancestor: boolean,
    body: boolean,
    options?: { clothes: GarmentOptions; slot: number },
    skirt?: boolean,
  ) {
    const writes = new Map<bigint, boolean>([[rootId, active]])
    function write(name: string, value: boolean) {
      const id = names.get(name)
      if (id !== undefined) writes.set(id, value)
    }
    for (const [name, value] of Object.entries(layers)) write(name, value)
    if (targets && options) {
      for (const [id, value] of garmentOptionWrites(targets, options.clothes, options.slot))
        writes.set(id, value.activeSelf)
    }
    if (skirt !== undefined) write('db_skirt', skirt)
    const activity = new Map<bigint, Activity>()
    for (const node of nodes) {
      const activeSelf = writes.get(node.id) ?? node.activeSelf
      const inherited =
        node.parent === null
          ? node.implanted
            ? body
            : ancestor
          : activity.get(node.parent)!.activeInHierarchy
      activity.set(node.id, { activeSelf, activeInHierarchy: activeSelf && inherited })
    }
    function visible(p: { enabled: boolean; rig: { gameObjectId: bigint } }) {
      return p.enabled && activity.get(p.rig.gameObjectId)!.activeInHierarchy
    }
    return {
      root: activity.get(rootId)!,
      nodes: activity as ReadonlyMap<bigint, Activity>,
      parts: parts.filter(visible),
      lines: lines.filter(visible),
    }
  }
  return { garment, accessory, names: names as ReadonlyMap<string, bigint>, renderer, evaluate }
}
