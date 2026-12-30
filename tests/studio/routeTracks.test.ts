import { expect, it } from 'vitest'
import { readStudio } from '../../src/formats/studio'
import { readRouteControls } from '../../src/formats/studio/routes'
import { memorySource } from '../../src/io/source'
import { readTimeline } from '../../src/timeline'
import { studioMotion } from '../../src/timeline/studio'
import { mountStudioMotion, studioHierarchy, studioRoot } from '../../src/timeline/studioRig'
import { studioRoutePath } from '../../src/timeline/studioRoutePath'
import { studioScenePlayback, type StudioSceneTick } from '../../src/timeline/studioScenePlayback'
import { frameTime } from '../../src/timeline/time'
import { routeScene } from '../fixtures/route'

const identity = [0, 0, 0, 1]
const halfTurn = [0, 1, 0, 0]
const point = 'p_RoutePoint'
const aid = point + '/Aid'

function guide(path: string, a: number[], b = a) {
  function key(value: number[], time: number) {
    const data = value.map((v, i) => 'value' + 'XYZW'[i] + '="' + v + '"').join(' ')
    return '<keyframe time="' + time + '" ' + data + '/>'
  }
  const id = a.length === 4 ? 'guideObjectRot' : 'guideObjectPos'
  return `<interpolable owner="Timeline" id="${id}" objectIndex="0" guideObjectPath="${path}">
    ${key(a, 0)}${key(b, 1)}</interpolable>`
}

async function setup(writers: string, seeks: ReadonlyMap<number, number>) {
  const file = memorySource(await routeScene('1.0.4.2'))
  const scene = await readStudio(file)
  const controls = await readRouteControls(file, scene.routeIndex.get(10)!)
  const zero = [0, 0, 0] as const
  const object = { ...scene.objects[0]!, position: zero, rotation: zero }
  const root = studioRoot(object, ['position', 'rotation'])
  // Use the native single-precision length, including both extrapolated
  // endpoints, to put the straight segment exactly on a one-second boundary.
  const { length } = studioRoutePath([zero, [0, 0, 4]], 1, 21)
  expect(length).toBeCloseTo(12, 5)
  const points = controls.points.map((p, i) => ({
    ...p,
    rotation: zero,
    position: [0, 0, 4 * i] as const,
    connection: 0,
    speed: length,
    easeType: 21,
    link: false,
  }))
  const timeline = readTimeline(
    new TextEncoder().encode('<root duration="2">' + writers + '</root>'),
  )
  const context = { sceneId: 'clock', objects: [object] }
  const bound = studioMotion(timeline.tracks, context)
  expect(bound.issues).toEqual([])
  const ticks: StudioSceneTick[] = Array.from({ length: 42 }, (_, i) => ({
    time: frameTime(BigInt(i), 4),
    unscaledSeconds: 0.25,
    ...(seeks.has(i) && { timeline: { seek: seeks.get(i)! } }),
  }))
  const route = { ...controls, points, active: false, loop: false, orient: 0 }
  return { root, route, timeline, ticks, context, bound }
}

it('follows a direct seek in the late reset without rewriting the earlier pose', async () => {
  const { root, route, timeline, ticks, bound } = await setup(
    guide(point, identity, halfTurn) + guide(point, [8, 7, 6]),
    new Map([
      [21, 1],
      [23, 0],
      [25, 1],
    ]),
  )
  const sequence = studioScenePlayback(timeline, ticks)
  const branch = sequence.route(root, route, bound, (_, index) =>
    index === 23 ? { afterUpdate: 'stop' } : index === 24 ? { afterUpdate: 'reset' } : undefined,
  )
  const program = mountStudioMotion(bound, 'clock', [root, ...branch.mounts])
  const start = program.channels.get(branch.points[0]!.point.id)!
  const child = program.channels.get(branch.childRoot.id)!
  const rows = Array.from(sequence.replay(program))
  const jump = rows[21]!
  expect(jump.update.value(start.rotation)).toEqual(identity)
  expect(jump.command.value(start.rotation)).toEqual(halfTurn)
  expect(jump.command.value(child.rotation)).toEqual(identity)
  expect(jump.frame.value(child.rotation)).toEqual(halfTurn)
  expect(jump.frame.value(child.position)).toEqual([0, 0, 0])
  expect(jump.frame.value(program.guideOnly[0]!.target)).toEqual([8, 7, 6])
  expect(rows[22]!.update.value(child.rotation)).toEqual(halfTurn)
  expect(rows[23]!.frame.value(child.rotation)).toEqual(halfTurn)
  expect(rows[24]!.frame.value(child.rotation)).toEqual(identity)
  expect(rows[25]!.frame.value(child.rotation)).toEqual(halfTurn)
  const muted = studioScenePlayback(timeline, ticks, { muted: [timeline.tracks[0]!.id] })
  expect(muted.route(root, route, bound).childRoot.route(ticks[25]!.time).rotation).toEqual(
    identity,
  )
})

it('captures only the active aid and start orientation when entering a curve', async () => {
  const { root, route, timeline, ticks, bound } = await setup(
    guide(aid, [0, 0, 2], [3, 0, -2]) + guide(point, identity, halfTurn),
    new Map([
      [21, 1],
      [23, 0],
    ]),
  )
  const points = route.points.map((p, i) => (i ? p : { ...p, connection: 1 }))
  const sequence = studioScenePlayback(timeline, ticks)
  const branch = sequence.route(root, { ...route, points }, bound, (_, i) =>
    i === 22 || i === 32 ? { command: 'play' } : undefined,
  )
  const pose = (i: number) => branch.childRoot.route(ticks[i]!.time)
  expect(pose(22).rotation).toEqual(halfTurn)
  expect(pose(25).position[0]).toBeLessThan(-1)
  expect(pose(32).rotation).toEqual(identity)
  expect(pose(35).position[0]).toBe(0)
  expect(pose(25).position[0]).toBeLessThan(-1)
  const solo = studioScenePlayback(timeline, ticks, { solo: [timeline.tracks[1]!.id] })
  const held = solo.route(root, { ...route, points }, bound, (_, i) =>
    i === 22 ? { command: 'play' } : undefined,
  )
  expect(held.childRoot.route(ticks[25]!.time).position).not.toEqual(pose(25).position)
})

it('holds the world path while the root is translated and turned', async () => {
  const { root, route, timeline, ticks, bound } = await setup(
    guide('', [0, 0, 0], [2, 0, 0]) + guide('', identity, halfTurn),
    new Map([[23, 1]]),
  )
  const sequence = studioScenePlayback(timeline, ticks)
  const branch = sequence.route(root, route, bound, (_, i) =>
    i === 21 ? { command: 'play' } : undefined,
  )
  const pose = (i: number) => branch.childRoot.route(ticks[i]!.time)
  expect(pose(23).position).toEqual([0, 0, 1])
  expect(pose(24).position).toEqual([2, 0, -2])
  expect(pose(26).position).toEqual([2, 0, -4])
})

it('requires a solved world basis for nested and constraint-driven route roots', async () => {
  const { root, route, timeline, ticks, context, bound } = await setup(
    guide(point, identity),
    new Map(),
  )
  const sequence = studioScenePlayback(timeline, ticks)
  expect(() => sequence.route({ ...root, parent: 'other' }, route, bound)).toThrow('basis')
  const constrained = studioMotion(timeline.tracks, {
    ...context,
    objects: [...context.objects, { key: 12, kind: 3 }],
    constraints: [
      { parentObjectIndex: '1', parentPath: '', childObjectIndex: '0', childPath: aid },
    ],
  })
  expect(() => sequence.route(root, route, constrained)).toThrow('solved steps')
})

it('drives the first aid in world space before capturing the next curve and retaining outgoing links', async () => {
  const { root, route, ticks, context } = await setup(
    '',
    new Map([
      [21, 1],
      [24, 0],
    ]),
  )
  const writers = (guide('', identity, halfTurn) + guide('', [-3, 0, 2], [3, 0, 2])).replaceAll(
    'objectIndex="0"',
    'objectIndex="1"',
  )
  const timeline = readTimeline(
    new TextEncoder().encode('<root duration="2">' + writers + '</root>'),
  )
  const folder = { ...context.objects[0]!, kind: 3, key: 12, position: [-3, 0, 2] as const }
  const follower = { ...folder, key: 13 }
  const source = studioRoot(folder, ['position', 'rotation'])
  const links = {
    enabled: 'true',
    parentObjectIndex: '1',
    parentPath: '',
    childObjectIndex: '0',
    position: 'true',
    rotation: 'false',
    scale: 'false',
    positionOffsetX: '0',
    positionOffsetY: '0',
    positionOffsetZ: '0',
  }
  const outgoing = {
    ...links,
    uniqueLoadId: '3',
    parentObjectIndex: '0',
    parentPath: aid,
    childObjectIndex: '2',
    childPath: '',
  }
  const scene = {
    ...context,
    objects: [...context.objects, folder, follower],
    constraints: [
      {
        ...links,
        uniqueLoadId: '1',
        childPath: point,
        position: 'false',
        rotation: 'true',
        rotationOffsetX: '0',
        rotationOffsetY: '0',
        rotationOffsetZ: '0',
        rotationOffsetW: '1',
      },
      { ...links, uniqueLoadId: '2', childPath: aid },
      outgoing,
    ],
  }
  const bound = studioMotion(timeline.tracks, scene)
  expect(bound.issues).toEqual([])
  const sequence = studioScenePlayback(timeline, ticks)
  const points = route.points.map((p, i) => (i ? p : { ...p, connection: 1 }))
  const branch = sequence.drivenRoute(root, { ...route, points }, bound, [source], (_, i) =>
    i === 23 ? { command: 'play' } : undefined,
  )
  const program = mountStudioMotion(bound, context.sceneId, [
    root,
    ...branch.mounts,
    source,
    studioRoot(follower, ['position', 'rotation']),
  ])
  expect(program.constraintIssues).toEqual([])
  const rows = Array.from(sequence.replay(program))
  const child = program.channels.get(branch.childRoot.id)!
  const destination = program.channels.get('object/13')!.position
  const handle = program.channels.get(branch.points[0]!.aid.id)!.position
  expect(rows[8]!.frame.writer(handle)).toBeUndefined()
  expect(rows[9]!.frame.value(handle)).toEqual([-3, 0, 2])
  expect(rows[21]!.frame.value(child.rotation)).toEqual(identity)
  expect(rows[22]!.update.value(child.rotation)).toEqual(identity)
  expect(rows[22]!.frame.value(child.rotation)).toEqual(halfTurn)
  expect(rows[22]!.frame.value(handle)).toEqual([-3, 0, -2])
  expect(rows[22]!.frame.value(destination)).toEqual([3, 0, 2])
  expect(rows[25]!.frame.value(destination)).toEqual([-3, 0, 2])
  const curve = studioRoutePath(
    [
      [0, 0, 0],
      [3, 0, 2],
      [0, 0, 4],
    ],
    route.points[0]!.speed,
    21,
  )
  expect(rows[26]!.frame.value(child.position)).toEqual(
    curve.position(Math.fround(0.5 / curve.duration)),
  )
  expect(() => sequence.drivenRoute(root, route, bound, [])).toThrow('Unbound parent')
  const duplicate = studioMotion(timeline.tracks, {
    ...scene,
    constraints: [...scene.constraints, { ...outgoing, uniqueLoadId: '1' }],
  })
  expect(() => sequence.drivenRoute(root, route, duplicate, [source])).toThrow(
    'Duplicate constraint',
  )
  const cycle = studioMotion(timeline.tracks, {
    ...scene,
    constraints: [...scene.constraints, { ...outgoing, uniqueLoadId: '4', childObjectIndex: '1' }],
  })
  expect(() => sequence.drivenRoute(root, route, cycle, [source])).toThrow('cycle')
})

it('uses current parent movement and defers the effect of a late reset on two nested routes', async () => {
  const { route, timeline, ticks, context } = await setup('', new Map())
  const parent = context.objects[0]!
  const objects = [
    parent,
    { ...parent, key: 30, parent: 20 },
    { ...parent, key: 20, parent: parent.key },
  ]
  const records = new Map(objects.map(({ key }) => [key, { ...route, key, active: true }]))
  const sequence = studioScenePlayback(timeline, ticks)
  const bound = studioMotion(timeline.tracks, { ...context, objects })
  const tree = studioHierarchy(
    objects,
    () => ['position', 'rotation'],
    undefined,
    sequence.routes(records, bound, (key, _, i) =>
      key === parent.key && i === 2 ? { afterUpdate: 'reset' } : undefined,
    ),
  )
  expect(tree.unavailable).toEqual([])
  const program = mountStudioMotion(bound, context.sceneId, tree.mounts)
  const rows = Array.from(sequence.replay(program))
  const child = (key: number) => program.channels.get('object/' + key + '/route/children')!.position
  expect(rows[2]!.update.value(child(10))).toEqual([0, 0, 1])
  expect(rows[2]!.frame.value(child(10))).toEqual([0, 0, 0])
  expect(rows[2]!.frame.value(child(20))).toEqual([0, 0, 0])
  expect(rows[3]!.update.value(child(20))).toEqual([0, 0, 2])
  expect(rows[3]!.update.value(child(30))).toEqual([0, 0, 0])
  expect(rows[5]!.frame.value(child(20))).toEqual([0, 0, 4])
  expect(rows[5]!.frame.value(child(30))).toEqual([0, 0, 0])
})

it('launches a nested path before an idle parent first copies its start orientation', async () => {
  const { route, timeline, ticks, context } = await setup('', new Map())
  const object = context.objects[0]!
  const objects = [object, { ...object, key: 20, parent: object.key, position: [1, 0, 0] as const }]
  const points = route.points.map((p) => ({ ...p, rotation: [0, 90, 0] as const }))
  const records = new Map([
    [object.key, { ...route, points }],
    [20, { ...route, key: 20, active: true }],
  ])
  const sequence = studioScenePlayback(timeline, ticks)
  const bound = studioMotion(timeline.tracks, { ...context, objects })
  const tree = studioHierarchy(
    objects,
    () => ['position', 'rotation'],
    undefined,
    sequence.routes(records, bound),
  )
  const program = mountStudioMotion(bound, context.sceneId, tree.mounts)
  const rows = Array.from(sequence.replay(program))
  const child = program.channels.get('object/20/route/children')!.position
  expect(rows[0]!.frame.value(child)).toEqual([0, 0, 0])
  expect(rows[1]!.update.value(child)).toEqual([expect.closeTo(-1, 5), 0, expect.closeTo(1, 5)])
  expect(rows[2]!.update.value(child)).toEqual([expect.closeTo(-2, 5), 0, expect.closeTo(1, 5)])
})

it('takes a moved folder from the native clock and rejects an incomplete hierarchy', async () => {
  const { route, timeline, ticks, context } = await setup(
    guide('', [0, 0, 0], [3, 0, 0]),
    new Map([[23, 1]]),
  )
  const object = context.objects[0]!
  const objects = [
    { ...object, kind: 3 },
    { ...object, key: 20, parent: object.key },
  ]
  const records = new Map([[20, { ...route, key: 20 }]])
  const sequence = studioScenePlayback(timeline, ticks)
  const bound = studioMotion(timeline.tracks, { ...context, objects })
  const assemble = sequence.routes(records, bound, (_, __, i) =>
    i === 21 ? { command: 'play' } : undefined,
  )
  const tree = studioHierarchy(objects, () => ['position', 'rotation'], undefined, assemble)
  const program = mountStudioMotion(bound, context.sceneId, tree.mounts)
  const rows = Array.from(sequence.replay(program))
  const child = program.channels.get('object/20/route/children')!.position
  expect(rows[23]!.frame.value(child)).toEqual([0, 0, 1])
  expect(rows[24]!.frame.value(child)).toEqual([-3, 0, 2])
  expect(() =>
    studioHierarchy(objects, () => [], undefined, sequence.routes(new Map(), bound)),
  ).toThrow('controls')
  const nested = tree.mounts.find((node) => node.id === 'object/20')!
  expect(() => sequence.routes(records, bound)(nested, objects[1]!)).toThrow('ancestor')
})
