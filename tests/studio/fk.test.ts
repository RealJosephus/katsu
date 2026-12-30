import { expect, it } from 'vitest'
import type { StudioBone } from '../../src/formats/studio/skeleton'
import { readStudio } from '../../src/formats/studio'
import { readActorRigControls } from '../../src/formats/studio/controls'
import { studioBoneTable } from '../../src/formats/studio/bones'
import { studioAttachmentTable } from '../../src/formats/studio/attachments'
import { studioActorBranch } from '../../src/timeline/studioActor'
import { memorySource, span } from '../../src/io/source'
import { studioFKMounts } from '../../src/timeline/studioFK'
import { studioBaseRig } from '../../src/timeline/studioSkeleton'
import { mountStudioMotion, studioRoot, studioHierarchy } from '../../src/timeline/studioRig'
import { studioMotion } from '../../src/timeline/studio'
import { createMotion } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import { readTimeline } from '../../src/timeline'
import { sampleControls } from '../fixtures/controls'

const source = memorySource(sampleControls(0))
const origin = { token: 'prefab', version: 'initial', size: 1024 }
const root = studioRoot(
  { key: 42, parent: null, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  [],
  7,
)
function bone(id: bigint, name: string, parent: bigint | null, path: string): StudioBone {
  return {
    id,
    name,
    parent,
    path,
    part: 'body',
    position: [0, 1, 0],
    scale: [1, 1, 1],
    rotation: [0, 0, 0, 1],
  }
}
function buildRig(extra: StudioBone[] = []) {
  const nodes = [
    bone(1n, 'Root', null, 'Root'),
    bone(2n, 'Arm', 1n, 'Root/Arm'),
    bone(3n, 'Hand', 2n, 'Root/Arm/Hand'),
    ...extra,
    { ...bone(8n, 'Look At Target', 1n, 'Root/Look At Target'), part: 'gaze' as const },
  ]
  return studioBaseRig(
    { origin, nodes: new Map(nodes.map((n) => [n.id, n])), gaze: 8n, work: [] },
    7,
  )
}
const rig = buildRig()
function sheet(rows: string[][]) {
  return {
    name: 'Bone_00',
    pathId: 100n,
    range: span(origin, 0, 128),
    rows: [['Id', 'Name', 'Label', 'Group', 'Level'], ...rows],
  }
}
const arm = ['3', 'Arm', 'Right arm', '3', '0']
const hand = ['5', 'Hand', 'Right hand', '5', '1']
const table = studioBoneTable([sheet([hand, arm])])
async function saved() {
  const scene = await readStudio(source)
  return readActorRigControls(source, scene.controlIndex.get(42)!)
}

it('attaches nested folders to a registered hand and resolves its animated world position', async () => {
  const controls = await saved()
  const head = { ...bone(9n, 'Top', 2n, 'Root/Arm/Top'), part: 'head' as const }
  const actorRig = buildRig([head])
  const points = studioAttachmentTable({
    ...sheet([
      ['0', '8', 'Hand', 'Right hand'],
      ['4', '1', 'Top', 'Head'],
      ['5', '1', 'Other', 'Missing'],
    ]),
    name: 'AccessoryPoint_00',
  })
  const actor = {
    kind: 0,
    key: 42,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    parent: null,
    attachment: null,
  } as const
  const hand = {
    ...actor,
    kind: 3,
    key: 60,
    parent: 42,
    attachment: 0,
    position: [0, 0, 2],
  } as const
  const nested = { ...hand, key: 62, parent: 60, attachment: null, position: [0, 0, 1] } as const
  const follower = { ...actor, kind: 3, key: 90 }
  const top = { ...hand, key: 63, attachment: 4 }
  const missing = { ...hand, key: 64, attachment: 5 }
  const detached = { ...nested, key: 65, parent: 64 }
  const objects = [nested, missing, detached, top, hand, follower, actor]
  const rigs = new Map([[42, actorRig]])
  const tree = studioHierarchy(
    objects,
    () => [],
    rigs,
    (root, object) => {
      if (object.kind !== 0) return
      const branch = studioActorBranch(root, actorRig, controls, table, points)
      expect(branch.issues).toEqual([{ number: 5, reason: 'Missing attachment point' }])
      return branch
    },
  )
  expect(tree.unmounted).toEqual([missing, detached])
  expect(tree.unavailable).toEqual([{ key: 64, parent: 42, attachment: 5 }])
  expect(tree.mounts.find((m) => m.id === 'object/63')!.parent).toBe('object/42/bone/9')
  expect(tree.mounts.find((m) => m.id === 'object/60')!.parent).toBe('object/42/bone/3')
  const bound = studioMotion([], { sceneId: 'branch', objects, rigs })
  const p = mountStudioMotion(bound, 'branch', tree.mounts)
  const motion = createMotion({
    ...p,
    world: {
      nodes: p.world.nodes,
      links: [
        {
          id: 'link',
          owner: 'editor',
          priority: 0,
          enabled: true,
          source: 'object/62',
          target: 'object/90',
          positionOffset: [0, 0, 0],
        },
      ],
    },
  })
  const frame = motion.sample(createPlayback().current)
  expect(frame.issues).toEqual([])
  expect(frame.value(p.channels.get('object/90')!.position)).toEqual([
    expect.closeTo(1.5, 12),
    3,
    expect.closeTo(3 * Math.cos(Math.PI / 6), 12),
  ])
})

it('isolates ambiguous attachment names, foreign parents and stale actor branches', async () => {
  const controls = await saved()
  const dup = buildRig([bone(7n, 'Arm', 3n, 'Root/Arm/Hand/Arm')])
  const first = ['0', '8', 'Arm', 'Arm point']
  const points = studioAttachmentTable({ ...sheet([first]), name: 'AccessoryPoint_00' })
  expect(studioActorBranch(root, dup, controls, table, points).issues).toEqual([
    { number: 0, reason: 'Ambiguous attachment point' },
  ])
  expect(() =>
    studioAttachmentTable({ ...sheet([first, first]), name: 'AccessoryPoint_00' }),
  ).toThrow('Invalid Studio attachment')
  const actor = {
    kind: 0,
    key: 42,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    parent: null,
    attachment: null,
  } as const
  const assemble = (parent: string, generation: number, point: string) =>
    studioHierarchy(
      [actor],
      () => [],
      new Map([[42, rig]]),
      () => ({
        mounts: [
          {
            ...root,
            id: 'arm',
            parent,
            address: { ...root.address!, kind: 'body', path: 'Root/Arm', generation },
          },
        ],
        attachments: new Map([[0, point]]),
      }),
    )
  expect(() => assemble('object/43', 7, 'arm')).toThrow('Invalid Studio branch')
  expect(() => assemble(root.id, 6, 'arm')).toThrow('Stale Studio branch')
  expect(() => assemble(root.id, 7, 'other')).toThrow('Invalid Studio attachment')
  expect(() => assemble(root.id, 7, root.id)).toThrow('Invalid Studio attachment')
})

it('keeps row provenance while skipping empty registrations and loading later replacements', () => {
  const first = sheet([['empty'], ['44', '', 'empty', '0', '1'], arm, hand])
  const second = { ...sheet([[' 3 ', 'Arm', 'New arm', '4', '1']]), name: 'Bone_02' }
  const result = studioBoneTable([first, second])
  expect(result.skipped).toEqual([
    { table: 0, row: 1 },
    { table: 0, row: 2 },
  ])
  expect(result.replaced).toEqual([
    { number: 3, bone: 'Arm', label: 'Right arm', group: 3, level: 0, table: 0, row: 3 },
  ])
  expect(result.entries.get(3)).toMatchObject({ label: 'New arm', group: 4, table: 1, row: 1 })
  expect(result.entries.get(5)?.row).toBe(4)
  expect(() => studioBoneTable([{ ...first, name: 'ItemBone_00' }])).toThrow('bone table')
  for (const field of ['', '-1', '1.2', '14', '1e1'])
    expect(() => studioBoneTable([sheet([['3', 'Arm', '', field, '1']])])).toThrow('classification')
})

it('uses the card for level filtering and keeps saved FK rotation separate from rest TRS', async () => {
  const controls = await saved()
  expect([controls.savedSex, controls.sex]).toEqual([0, 1])
  const result = studioFKMounts(root, rig, controls, table)
  expect(result.issues).toEqual([])
  expect(result.bindings).toMatchObject([
    { number: 3, key: 103, active: true, controller: 1, selection: 9, path: 'Root/Arm' },
    { number: 5, key: 105, active: false, controller: 32, selection: 32, path: 'Root/Arm/Hand' },
  ])
  const old = rig.skeleton.nodes.get(2n)!
  expect(result.mounts[1]!.rotation).toEqual([
    0,
    expect.closeTo(Math.sin(Math.PI / 12), 14),
    0,
    expect.closeTo(Math.cos(Math.PI / 12), 14),
  ])
  expect(result.mounts[1]!.position).toEqual(old.position)
  expect(result.mounts[2]!.rotation).toEqual([0, 0, 0, 1])
  expect(old.rotation).toEqual([0, 0, 0, 1])
  const filtered = studioBoneTable([sheet([['3', 'Arm', '', '0', '2'], hand])])
  expect(studioFKMounts(root, rig, controls, filtered).issues).toEqual([
    { number: 3, reason: 'Unavailable FK level for this actor' },
  ])
  expect(studioFKMounts(root, rig, { ...controls, sex: 0 }, filtered).issues).toEqual([])
  const paused = studioFKMounts(
    root,
    rig,
    { ...controls, fk: { ...controls.fk, enabled: false } },
    table,
  )
  expect(paused.mounts[1]!.rotation).toEqual(old.rotation)
  expect(paused.bindings.every((b) => !b.active)).toBe(true)
})

it('does not attach a foreign, ambiguous or competing FK definition', async () => {
  const controls = await saved()
  const dup = buildRig([bone(7n, 'Arm', 3n, 'Root/Arm/Hand/Arm')])
  expect(studioFKMounts(root, dup, controls, table).issues).toEqual([
    { number: 3, reason: 'Ambiguous FK bone' },
  ])
  const same = studioBoneTable([sheet([arm, ['5', 'Arm', '', '5', '1']])])
  const conflict = studioFKMounts(root, rig, controls, same)
  expect(conflict.bindings).toEqual([])
  expect(conflict.issues.map((i) => i.number)).toEqual([3, 5])
  const hair = studioBoneTable([sheet([['3', 'Arm', '', '7', '1']])])
  expect(studioFKMounts(root, rig, controls, hair).issues.map((i) => i.reason)).toEqual([
    'Missing mounted hair root',
    'Unregistered bone number',
  ])
  const missing = studioBoneTable([sheet([hand, ['3', 'Other', '', '3', '0']])])
  expect(studioFKMounts(root, rig, controls, missing).issues[0]?.reason).toBe('Missing FK bone')
})

it('samples all guide fields while limiting transform writes to the registered rotation', async () => {
  const controls = await saved()
  const { mounts } = studioFKMounts(root, rig, controls, table)
  const encoded = new TextEncoder().encode(
    '<root>' +
      ['Pos', 'Scale', 'Rot']
        .map(
          (key) =>
            '<interpolable owner="Timeline" id="guideObject' +
            key +
            '" objectIndex="0" guideObjectPath="Root/Arm">' +
            '<keyframe time="0" valueX="1" valueY="0" valueZ="0" valueW="0"/></interpolable>',
        )
        .join('') +
      '</root>',
  )
  const bound = studioMotion(readTimeline(encoded).tracks, {
    objects: [{ key: 42, kind: 0 }],
    rigs: new Map([[42, rig]]),
    sceneId: 'fk',
  })
  const program = mountStudioMotion(bound, 'fk', [root, ...mounts])
  const channels = program.channels.get(mounts[1]!.id)!
  expect(program.unbound).toEqual([])
  expect(program.guideOnly.map((g) => g.axis)).toEqual(['position', 'scale'])
  const frame = createMotion(program).sample(createPlayback().current)
  for (const { id, target } of program.guideOnly) {
    expect(frame.value(target)).toEqual([1, 0, 0])
    expect(frame.writer(target)?.id).toBe(id)
  }
  expect(frame.value(channels.position)).toEqual([0, 1, 0])
  expect(frame.value(channels.scale)).toEqual([1, 1, 1])
  expect(frame.value(channels.rotation)).toEqual([1, 0, 0, 0])
  expect(frame.writer(channels.position)).toBeUndefined()
  expect(frame.writer(channels.scale)).toBeUndefined()
})
