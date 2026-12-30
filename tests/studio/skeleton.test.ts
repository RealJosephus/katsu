import { expect, it } from 'vitest'
import type { ObjectLinks, ObjectPointer } from '../../src/assets/objectLinks'
import type { RigNode } from '../../src/assets/rig'
import { assembleStudioSkeleton } from '../../src/formats/studio/skeleton'
import { span } from '../../src/io/source'
import { createMotion } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import { studioMotion } from '../../src/timeline/studio'
import { mountStudioMotion, studioRoot } from '../../src/timeline/studioRig'
import { studioBaseMounts, studioBaseRig } from '../../src/timeline/studioSkeleton'
import { readTimeline } from '../../src/timeline'

const origin = { token: 'bundle', version: 'initial', size: 1024 }
const range = span(origin, 16, 12)
const identity = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as const
function pointer(field: string, type: string, pathId: bigint): ObjectPointer {
  return {
    field,
    type: 'PPtr<' + type + '>',
    fileId: 0,
    pathId,
    kind: 'local',
    range,
    target: range,
    external: null,
  }
}
function record(pathId: bigint, pointers: ObjectPointer[]): ObjectLinks {
  return { pathId, range, name: null, nameRange: null, pointers, streams: [] }
}
function fixture() {
  const nodes = new Map<bigint, RigNode>()
  const targets = Array.from({ length: 13 }, (_, i) => BigInt(100 + i))
  function node(
    id: bigint,
    parent: bigint | null,
    name: string,
    children: bigint[] = [],
    pose: Partial<RigNode> = {},
  ) {
    nodes.set(id, { ...identity, gameObjectId: id + 1000n, name, id, parent, children, ...pose })
  }
  node(1n, null, 'p_cf_body_bone', [2n, ...targets.toReversed()], { position: [0, 1, 0] })
  node(2n, 1n, 'cf_j_head', [3n, 4n], { position: [0, 1, 0], rotation: [0, 1, 0, 0] })
  node(3n, 2n, 'cf_s_head')
  node(4n, 2n, 'Look At Target', [], { position: [0, 0, 0.25] })
  node(5n, null, 'p_cf_head_bone', [6n])
  node(6n, 5n, 'Face')
  for (const id of targets) node(id, 1n, 'Control' + id)
  const owner = record(1001n, [
    pointer('m_Component[0].component', 'Component', 22n),
    pointer('m_Component[1].component', 'Component', 21n),
  ])
  const gameObject = pointer('m_GameObject', 'GameObject', owner.pathId)
  const setup = record(21n, [
    gameObject,
    pointer('_fullBodyIK', '$FullBodyBipedIK', 22n),
    pointer('_lookAtTarget', '$Transform', 4n),
  ])
  const references = targets.map((id, i) =>
    pointer(
      i < 9
        ? 'solver.effectors[' + i + '].target'
        : 'solver.chain[' + (i - 8) + '].bendConstraint.bendGoal',
      '$Transform',
      id,
    ),
  )
  const solver = record(22n, [gameObject, ...references.slice(9), ...references.slice(0, 9)])
  const tree = { origin, roots: [5n, 1n], nodes }
  return { tree, owner, setup, solver }
}
const actor = studioRoot(
  { key: 42, parent: null, position: [2, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  [],
  7,
)
const controls = {
  key: 42,
  gaze: { key: 72, position: [0, -1, 0], rotation: [90, 45, 0], scale: [0, 0, 0] },
} as const

it('attaches both prefabs without altering the source and derives slot order from solver fields', () => {
  const { tree, owner, setup, solver } = fixture()
  const skeleton = assembleStudioSkeleton(tree, owner, setup, solver)
  expect(tree.nodes.get(5n)!.parent).toBeNull()
  expect(skeleton.nodes.get(5n)!.parent).toBe(3n)
  const rig = studioBaseRig(structuredClone(skeleton), 7)
  expect(rig.workSlots.map((s) => s.path.split('/').at(-1))).toEqual(
    Array.from({ length: 13 }, (_, i) => 'Control' + (i + 100)),
  )
  expect(rig.gazeParents).toEqual(['BodyTop/p_cf_body_bone/cf_j_head'])
  expect(rig.headPaths[1]).toBe(rig.gazeParents[0] + '/cf_s_head/p_cf_head_bone/Face')
  const mounts = studioBaseMounts(actor, rig, controls)
  const gaze = mounts.find((m) => m.address?.kind === 'gaze')!
  expect(gaze).toMatchObject({
    position: [0, -1, 0],
    rotation: [0, 0, 0, 1],
    scale: [1, 1, 1],
    localGuide: ['position'],
  })
  expect(gaze.parent).toBe(mounts.find((m) => m.address?.path === rig.gazeParents[0])!.id)
  expect(() => studioBaseMounts(actor, studioBaseRig(skeleton, 8), controls)).toThrow('Stale')
  expect(() => studioBaseMounts(actor, rig, { ...controls, key: 1 })).toThrow('Stale')
})

it('solves a gaze offset in head space after the local guide and preserves its writer', () => {
  const { tree, owner, setup, solver } = fixture()
  const rig = studioBaseRig(assembleStudioSkeleton(tree, owner, setup, solver), 7)
  const path = rig.gazeParents[0] + '/Look At Target'
  const mounts = studioBaseMounts(actor, rig, controls)
  const gaze = mounts.find((m) => m.address?.kind === 'gaze')!
  const parent = studioRoot(
    { key: 5, parent: null, position: [4, 6, 2], rotation: [0, 0, 0], scale: [1, 1, 1] },
    [],
  )
  const { tracks } = readTimeline(
    new TextEncoder().encode(
      '<root><interpolable owner="Timeline" id="guideObjectPos" objectIndex="1" guideObjectPath="' +
        path +
        '"><keyframe time="0" valueX="1" valueY="2" valueZ="3"/></interpolable></root>',
    ),
  )
  const bound = studioMotion(tracks, {
    sceneId: 'gaze',
    objects: [
      { key: 42, kind: 0 },
      { key: 5, kind: 3 },
    ],
    rigs: new Map([[42, rig]]),
    constraints: [
      {
        uniqueLoadId: '9',
        parentObjectIndex: '0',
        parentPath: '',
        childObjectIndex: '1',
        childPath: path,
        enabled: 'true',
        position: 'true',
        positionOffsetX: '0',
        positionOffsetY: '0',
        positionOffsetZ: '1',
        rotation: 'false',
        scale: 'false',
      },
    ],
  })
  const program = mountStudioMotion(bound, 'gaze', [actor, ...mounts, parent])
  expect(program.constraintIssues).toEqual([])
  expect(program.unbound).toEqual([])
  const sample = createMotion(program).sample(createPlayback().current)
  const key = program.channels.get(gaze.id)!.position
  expect(sample.value(key)).toEqual([-2, 4, -3])
  expect(sample.contributions(key).map((w) => w.owner)).toEqual(['Timeline', 'NodesConstraints'])
  expect(sample.writer(key)?.id).toBe('nodesConstraints/9')
})

it('rejects crossed files, misowned components, duplicate slots and detached targets', () => {
  const { tree, owner, setup, solver } = fixture()
  const build = (record: ObjectLinks) => assembleStudioSkeleton(tree, owner, setup, record)
  expect(() => build({ ...solver, range: { ...range, version: 'later' } })).toThrow(
    'Source version',
  )
  expect(() => build({ ...solver, pathId: 55n })).toThrow('body component')
  expect(() => build({ ...solver, pointers: [...solver.pointers, solver.pointers[1]!] })).toThrow(
    'ambiguous',
  )
  function redirect(id: bigint) {
    return build({
      ...solver,
      pointers: solver.pointers.map((p) =>
        p.field === 'solver.effectors[2].target' ? { ...p, pathId: id } : p,
      ),
    })
  }
  expect(() => redirect(100n)).toThrow('Repeated')
  expect(() => redirect(6n)).toThrow('work attachment')
  tree.nodes.set(2n, { ...tree.nodes.get(2n)!, name: 'wrong' })
  expect(() => build(solver)).toThrow('gaze attachment')
})
