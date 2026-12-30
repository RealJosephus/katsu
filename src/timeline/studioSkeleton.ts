import type { ActorControls } from '../formats/studio/controls'
import type { StudioSkeleton } from '../formats/studio/skeleton'
import type { StudioMount } from './studioRig'
import { indexRig, type CharacterRig } from './targets'

/** One shared base rig per asset generation. Resolve control slots from the solver's pointers. */
export function studioBaseRig(skeleton: StudioSkeleton, generation: number) {
  const { nodes, work, gaze } = skeleton
  const bodyPaths: string[] = [],
    headPaths: string[] = []
  for (const node of nodes.values()) {
    if (node.part === 'body') bodyPaths.push(node.path)
    if (node.part === 'head') headPaths.push(node.path)
  }
  const parent = nodes.get(gaze)!.parent!
  const rig: CharacterRig = {
    generation,
    bodyPaths,
    headPaths,
    gazeParents: [nodes.get(parent)!.path],
    workSlots: work.map((id, slot) => ({ path: nodes.get(id)!.path, slot })),
  }
  const paths = indexRig(rig)
  const ambiguous = new Set<string>()
  for (const [path, count] of [...paths.body, ...paths.head]) {
    if (count !== 1 || (paths.body.has(path) && paths.head.has(path))) ambiguous.add(path)
  }
  return { ...rig, skeleton, ambiguous }
}

/** Build the unshaped body and head under this actor. Only the gaze position is a local guide. */
export function studioBaseMounts(
  actor: StudioMount,
  rig: ReturnType<typeof studioBaseRig>,
  controls: Pick<ActorControls, 'key' | 'gaze'>,
) {
  const { address } = actor
  if (
    !address ||
    address.kind !== 'root' ||
    address.objectKey !== controls.key ||
    address.generation !== rig.generation
  )
    throw new Error('Stale Studio actor controls')
  const mounts: StudioMount[] = []
  const id = (pathId: bigint) => actor.id + '/bone/' + pathId
  for (const node of rig.skeleton.nodes.values()) {
    const { parent, part, path, position, rotation, scale } = node
    const gaze = part === 'gaze'
    mounts.push({
      id: id(node.id),
      parent: parent === null ? actor.id : id(parent),
      position: gaze ? controls.gaze.position : position,
      rotation,
      scale,
      ...(gaze && { localGuide: ['position'] as const }),
      ...(!rig.ambiguous.has(path) && {
        address: {
          objectKey: controls.key,
          generation: rig.generation,
          kind: part,
          path,
          slot: null,
        },
      }),
    })
  }
  return mounts
}
