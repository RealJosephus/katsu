import type { ActorControls } from '../formats/studio/controls'
import { indexRig, type CharacterRig } from './targets'
import { studioRotation, type StudioMount } from './studioRig'

// The saved FK array uses FKCtrl.parts order, while IK uses ascending group bits.
const fkGroups = [128, 256, 512, 1, 32, 64, 1024] as const
const ikGroups = [1, 2, 4, 8, 16] as const
// Studio stores body, then three controls per limb. The rig lists all effectors first.
const savedIds = [0, 1, 4, 7, 10, 3, 6, 9, 12, 2, 5, 8, 11] as const
const workGroups = [1, 16, 16, 16, 8, 8, 8, 4, 4, 4, 2, 2, 2] as const

export function studioPartitions(controls: Pick<ActorControls, 'fk' | 'ik'>) {
  function partition(groups: readonly number[], state: ActorControls['fk']) {
    if (groups.length !== state.active.length) throw new Error('Invalid Studio group count')
    return groups.reduce<number>(
      (mask, bit, index) => (state.enabled && state.active[index] ? mask | bit : mask),
      0,
    )
  }
  return { fk: partition(fkGroups, controls.fk), ik: partition(ikGroups, controls.ik) }
}

/** Work objects are parented to the actor. A work slot never stands for the solved joint. */
export function studioWorkControls(actor: StudioMount, rig: CharacterRig, controls: ActorControls) {
  const { key } = controls
  const address = actor.address
  if (
    !address ||
    address.kind !== 'root' ||
    address.objectKey !== key ||
    address.generation !== rig.generation
  )
    throw new Error('Stale Studio actor controls')
  const { work } = indexRig(rig)
  const partitions = studioPartitions(controls)
  const mounts: StudioMount[] = []
  const bindings: {
    id: string
    slot: number
    savedId: number
    key: number
    group: number
    active: boolean
  }[] = []
  const issues: { slot?: number; savedId?: number; reason: string }[] = []
  const registered = new Set<number>()
  for (const { path, slot } of rig.workSlots) {
    const leaf = path.slice(path.lastIndexOf('/') + 1)
    const savedId = savedIds[slot]
    if (savedId === undefined || work.get(leaf) !== slot) {
      issues.push({ slot, reason: 'Invalid or ambiguous work slot' })
      continue
    }
    const group = workGroups[savedId]
    registered.add(savedId)
    const target = controls.targets.get(savedId)
    if (!target) {
      issues.push({ slot, savedId, reason: 'Missing saved work target' })
      continue
    }
    const id = actor.id + '/work/' + slot
    const end = savedId !== 0 && savedId % 3 === 0
    mounts.push({
      id,
      parent: actor.id,
      position: target.position,
      rotation: studioRotation(target.rotation),
      scale: target.scale,
      address: {
        objectKey: key,
        generation: rig.generation,
        kind: 'work',
        path: leaf + '(work)',
        slot,
      },
      localGuide: end ? ['position', 'rotation'] : ['position'],
    })
    bindings.push({
      id,
      slot,
      savedId,
      key: target.key,
      group,
      active: (partitions.ik & group) !== 0,
    })
  }
  for (const savedId of controls.targets.keys())
    if (!registered.has(savedId)) issues.push({ savedId, reason: 'Unregistered work target' })
  return { partitions, mounts, bindings, issues }
}
