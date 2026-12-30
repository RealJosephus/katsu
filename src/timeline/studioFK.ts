import type { studioBoneTable } from '../formats/studio/bones'
import type { ActorRigControls } from '../formats/studio/controls'
import { studioPartitions } from './studioControls'
import { studioRotation, type StudioMount } from './studioRig'
import { studioBaseMounts, type studioBaseRig } from './studioSkeleton'

// The body controller has one switch. The selection mask also identifies each limb.
function groups(group: number) {
  if (group <= 4) return { controller: 1, selection: 1 | (1 << group) }
  const bit =
    group <= 6 ? 1 << group : group <= 9 ? 128 : group === 10 ? 256 : group <= 12 ? 512 : 1024
  return { controller: bit, selection: bit }
}

export interface StudioFKBinding {
  readonly number: number
  readonly key: number
  readonly level: number
  readonly controller: number
  readonly selection: number
  readonly active: boolean
  readonly mount: string
  readonly path: string
}

/** Resolve registered controls within this actor's skeleton. Hair has its own search root. */
export function studioFKMounts(
  actor: StudioMount,
  rig: ReturnType<typeof studioBaseRig>,
  controls: ActorRigControls,
  table: ReturnType<typeof studioBoneTable>,
) {
  const mounts = studioBaseMounts(actor, rig, controls)
  const { fk } = studioPartitions(controls)
  const bindings: StudioFKBinding[] = []
  const issues: { number: number; reason: string }[] = []
  const byName = new Map<string, number | null>()
  const pending = new Map<number, number[]>()
  for (const path of rig.ambiguous) byName.set(path.slice(path.lastIndexOf('/') + 1), null)
  for (const [index, mount] of mounts.entries()) {
    if (mount.address?.kind !== 'body') continue
    const path = mount.address.path
    const leaf = path.slice(path.lastIndexOf('/') + 1)
    byName.set(leaf, byName.has(leaf) ? null : index)
  }
  for (const number of controls.bones.keys()) {
    const entry = table.entries.get(number)
    if (!entry) {
      issues.push({ number, reason: 'Unregistered bone number' })
      continue
    }
    if (entry.level === 2 && controls.sex === 1) {
      issues.push({ number, reason: 'Unavailable FK level for this actor' })
      continue
    }
    if (entry.group >= 7 && entry.group <= 9) {
      issues.push({ number, reason: 'Missing mounted hair root' })
      continue
    }
    const index = byName.get(entry.bone)
    if (index === undefined || index === null) {
      issues.push({ number, reason: index === null ? 'Ambiguous FK bone' : 'Missing FK bone' })
      continue
    }
    const ids = pending.get(index) ?? []
    ids.push(number)
    pending.set(index, ids)
  }
  for (const [index, numbers] of pending) {
    if (numbers.length > 1) {
      for (const number of numbers) issues.push({ number, reason: 'Conflicting FK registrations' })
      continue
    }
    const number = numbers[0]!
    const entry = table.entries.get(number)!
    const saved = controls.bones.get(number)!
    const mount = mounts[index]!
    const { controller, selection } = groups(entry.group)
    const active = (fk & controller) !== 0
    mounts[index] = {
      ...mount,
      rotation: active ? studioRotation(saved.rotation) : mount.rotation,
      activeFK: active,
      localGuide: ['rotation'],
      guideOnly: { position: saved.position, scale: saved.scale },
    }
    bindings.push({
      number,
      key: saved.key,
      level: entry.level,
      controller,
      selection,
      active,
      mount: mount.id,
      path: mount.address!.path,
    })
  }
  return { mounts, bindings, issues }
}
