import { expect, it } from 'vitest'
import { encode } from '@msgpack/msgpack'
import { sampleStudio } from '../fixtures/studio'
import { readSceneAnimation } from '../../src/document/scene'
import { memorySource } from '../../src/io/source'
import { readTimeline } from '../../src/timeline'
import { studioMotion } from '../../src/timeline/studio'
import {
  mountStudioMotion,
  studioHierarchy,
  studioRoot,
  studioRotation,
  type StudioMount,
} from '../../src/timeline/studioRig'
import { createPlayback } from '../../src/timeline/playback'
import { createMotion } from '../../src/timeline/motion'
import { transformMatrix } from '../../src/assets/transforms'

const identity = { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } as const
it('follows folder transforms without silently parenting attachments to an item, route or actor root', () => {
  const group = {
    key: 10,
    kind: 3,
    parent: null,
    position: [1, 2, 0],
    rotation: [0, 0, 90],
    scale: [1, 1, 1],
    attachment: null,
  } as const
  const nested = { ...group, key: 7, parent: 10, position: [2, 0, 0] } as const
  const item = { ...group, key: 5, parent: 7, kind: 1 }
  const actor = { ...group, key: 11, parent: 10, kind: 0 }
  const route = { ...group, key: 15, parent: 7, kind: 4 }
  const detached = [
    { ...group, key: 6, parent: 5 },
    { ...group, key: 12, parent: 11, attachment: 4 },
    { ...group, key: 16, parent: 15 },
    { ...group, key: 18, parent: 12 },
  ]
  const objects = [...detached, nested, actor, item, route, group]
  const axes = () => ['position', 'rotation'] as const
  const { mounts, unmounted } = studioHierarchy(objects, axes, new Map([[11, { generation: 7 }]]))
  expect(unmounted).toEqual(detached)
  expect(mounts.find((m) => m.id === 'object/11')!.address?.generation).toBe(7)
  expect(mounts.find((m) => m.id === 'object/5')!.parent).toBe('object/7')
  expect(() => studioHierarchy([...objects, item], axes)).toThrow('Duplicate Studio object key')
  const mounted = mountStudioMotion(
    studioMotion([], { sceneId: 'folder', objects }),
    'folder',
    mounts,
  )
  const sample = createMotion({
    ...mounted,
    world: {
      ...mounted.world,
      links: [
        {
          id: 'follow',
          owner: 'editor',
          priority: 0,
          source: 'object/7',
          target: 'object/11',
          positionOffset: [1, 0, 0],
          enabled: true,
        },
      ],
    },
  }).sample(createPlayback().current)
  expect(sample.issues).toEqual([])
  const p = sample.value(mounted.channels.get('object/11')!.position)
  expect(p).toEqual([expect.closeTo(2, 12), expect.closeTo(1, 12), expect.closeTo(0, 12)])
})

const child: StudioMount = {
  ...identity,
  id: 'arm',
  parent: null,
  localGuide: ['rotation'],
  address: { objectKey: 30, kind: 'body', path: 'upper/arm', slot: null, generation: 2 },
}
const parent = studioRoot(
  { key: 5, parent: null, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  ['position'],
)
function bind() {
  const { tracks } = readTimeline(
    new TextEncoder().encode(
      '<root>' +
        '<interpolable owner="Timeline" id="guideObjectRot" objectIndex="1" guideObjectPath="upper/arm">' +
        '<keyframe time="0" valueX="1" valueY="0" valueZ="0" valueW="0"/></interpolable>' +
        '<interpolable owner="KKPE" id="boneRot" objectIndex="1" parameter="upper/arm">' +
        '<keyframe time="0" valueX="0" valueY="1" valueZ="0" valueW="0"/></interpolable></root>',
    ),
  )
  const rigs = new Map([
    [
      30,
      { generation: 2, bodyPaths: ['upper/arm'], headPaths: [], gazeParents: [], workSlots: [] },
    ],
  ])
  return studioMotion(tracks, {
    sceneId: 'shot',
    objects: [
      { key: 30, kind: 0 },
      { key: 5, kind: 3 },
    ],
    rigs,
    constraints: [
      {
        uniqueLoadId: '45',
        enabled: 'true',
        parentObjectIndex: '0',
        parentPath: '',
        childObjectIndex: '1',
        childPath: 'upper/arm',
        rotation: 'true',
        rotationOffsetX: '0',
        rotationOffsetY: '0',
        rotationOffsetZ: '1',
        rotationOffsetW: '0',
        scale: 'false',
        position: 'false',
      },
    ],
  })
}

it('routes active FK through its guide and keeps direct bone writes after world constraints', () => {
  const bound = bind()
  for (const activeFK of [false, true]) {
    const program = mountStudioMotion(bound, 'shot', [parent, { ...child, activeFK }])
    expect(program.unbound).toEqual([])
    expect(program.constraintIssues).toEqual([])
    const sample = createMotion(program).sample(createPlayback().current)
    expect(sample.issues).toEqual([])
    const key = program.channels.get('arm')!.rotation
    const trace = sample.contributions(key).map((w) => [w.owner, w.stage])
    expect(trace).toEqual(
      activeFK
        ? [
            ['Timeline', 'target'],
            ['KKPE', 'target'],
            ['NodesConstraints', 'constraint'],
          ]
        : [
            ['Timeline', 'target'],
            ['NodesConstraints', 'constraint'],
            ['KKPE', 'override'],
          ],
    )
    expect(sample.value(key)).toEqual(activeFK ? [0, 0, 1, 0] : [0, 1, 0, 0])
  }
})

it('rejects stale scene, duplicate addresses, detached guide axes and replaced rigs', () => {
  const bound = bind()
  expect(() => mountStudioMotion(bound, 'other', [child])).toThrow('Stale Studio scene')
  expect(() => mountStudioMotion(bound, 'shot', [child, { ...child, id: 'other' }])).toThrow(
    'Ambiguous Studio mount',
  )
  const missing = mountStudioMotion(bound, 'shot', [
    parent,
    { ...child, address: { ...child.address!, generation: 3 } },
  ])
  expect(missing.tracks).toHaveLength(0)
  expect(missing.unbound).toHaveLength(2)
  expect(missing.constraintIssues).toEqual([
    { index: 0, loadId: 45, reason: 'Unbound child transform' },
  ])
  const detached = mountStudioMotion(bound, 'shot', [parent, { ...child, localGuide: [] }])
  expect(detached.unbound).toEqual([{ id: 'track/0', reason: 'Missing local guide for rotation' }])
  expect(detached.tracks.map((t) => t.id)).toEqual(['track/1'])
})

it('applies rotations in native Z-X-Y order and requires an explicit parent for attachments', () => {
  const m = transformMatrix({ ...identity, id: 'object', rotation: studioRotation([90, 90, 90]) })
  // The X axis first turns to Y, then to Z, then back to X.
  expect(m[0]).toBeCloseTo(1, 14)
  expect(m[6]).toBeCloseTo(1, 14)
  expect(m[9]).toBeCloseTo(-1, 14)
  expect(() =>
    studioRoot(
      { key: 2, parent: 1, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
      [],
    ),
  ).toThrow('Expected a Studio root')
})

it.each([false, true])(
  'keeps independent constraints when the Timeline is missing or unreadable (%s)',
  async (damaged) => {
    const data = encode({
      ...(damaged && { timeline: [9, { sceneInfo: '<root/>' }] }),
      nodesConstraints: [
        0,
        {
          constraints: '<constraints version="1.2.1"><constraint uniqueLoadId="3"/></constraints>',
        },
      ],
    })
    const header = Buffer.alloc(13)
    header.write('\x04KKEx')
    header.writeInt32LE(3, 5)
    header.writeInt32LE(data.length, 9)
    const result = await readSceneAnimation(
      memorySource(Buffer.concat([sampleStudio(), header, data])),
    )
    expect(result.tracks).toEqual([])
    expect(result.constraints).toEqual([{ uniqueLoadId: '3' }])
    expect(result.sections.some((s) => s.startsWith('Timeline preserved only'))).toBe(damaged)
  },
)
