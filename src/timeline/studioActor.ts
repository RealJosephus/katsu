import type { StudioAttachment } from '../formats/studio/attachments'
import type { studioBoneTable } from '../formats/studio/bones'
import type { ActorRigControls } from '../formats/studio/controls'
import { studioWorkControls } from './studioControls'
import { studioFKMounts } from './studioFK'
import type { StudioMount } from './studioRig'
import type { studioBaseRig } from './studioSkeleton'

/** Points refer to named body or head transforms, independent of the selected FK group. */
export function studioActorBranch(
  actor: StudioMount,
  rig: ReturnType<typeof studioBaseRig>,
  controls: ActorRigControls,
  bones: ReturnType<typeof studioBoneTable>,
  points: ReadonlyMap<number, StudioAttachment>,
) {
  const fk = studioFKMounts(actor, rig, controls, bones)
  const work = studioWorkControls(actor, rig, controls)
  const names = new Map<string, string | null>()
  for (const path of rig.ambiguous) names.set(path.slice(path.lastIndexOf('/') + 1), null)
  for (const { id, address } of fk.mounts) {
    if (!address || (address.kind !== 'body' && address.kind !== 'head')) continue
    const name = address.path.slice(address.path.lastIndexOf('/') + 1)
    names.set(name, names.has(name) ? null : id)
  }
  const attachments = new Map<number, string>()
  const issues: { number: number; reason: string }[] = []
  for (const { number, reference } of points.values()) {
    const id = names.get(reference)
    if (!id)
      issues.push({
        number,
        reason: id === null ? 'Ambiguous attachment point' : 'Missing attachment point',
      })
    else attachments.set(number, id)
  }
  return { mounts: [...fk.mounts, ...work.mounts], attachments, issues, fk, work }
}
