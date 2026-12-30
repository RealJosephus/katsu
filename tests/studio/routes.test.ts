import { expect, it } from 'vitest'
import { readSceneAnimation } from '../../src/document/scene'
import { readStudio } from '../../src/formats/studio'
import { readRouteControls } from '../../src/formats/studio/routes'
import { memorySource } from '../../src/io/source'
import { createMotion } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import { studioMotion } from '../../src/timeline/studio'
import {
  mountStudioMotion,
  studioHierarchy,
  studioRoot,
  studioRotation,
} from '../../src/timeline/studioRig'
import { studioRouteGuides, studioStoppedRoute } from '../../src/timeline/studioRoute'
import { studioRouteMotion, studioRouteSteps } from '../../src/timeline/studioRouteMotion'
import { frameTime, rational } from '../../src/timeline/time'
import { routeScene } from '../fixtures/route'

it.each([
  ['1.0.0', 48, 103],
  ['1.0.3', 49, 103],
  ['1.0.4.2', 94, 903],
] as const)(
  'reads %s route controls after children and reserves hidden keys',
  async (version, stride, nextKey) => {
    const file = memorySource(await routeScene(version))
    const scene = await readStudio(file)
    expect(scene.objects.map((o) => [o.kind, o.key, o.parent])).toEqual([
      [4, 10, null],
      [5, 11, 10],
    ])
    expect(scene.nextKey).toBe(nextKey)
    const { routeIndex } = await readSceneAnimation(file)
    const index = routeIndex.get(10)!
    expect(index).toEqual(scene.routeIndex.get(10))
    const current = version === '1.0.4.2'
    expect(index).toMatchObject({
      version,
      key: 10,
      count: 2,
      active: version !== '1.0.0',
      loop: version === '1.0.0',
      visibleLine: version === '1.0.0',
      orient: current ? 2 : 0,
      color: current ? [Math.fround(0.3), 0, 1.5, 0.5] : [0, 0, 1, 1],
    })
    const { pointData } = index
    expect(pointData.length).toBe(4 + stride * 2)
    const calls: [number, number][] = []
    const { points } = await readRouteControls(
      {
        ...file,
        read(offset, length, signal) {
          calls.push([offset, length])
          return file.read(offset, length, signal)
        },
      },
      index,
    )
    expect(calls).toEqual([[pointData.offset, pointData.length]])
    expect(points.map((p) => p.legacyByte)).toEqual(version === '1.0.3' ? [1, 128] : [null, null])
    expect(points[0]!.link).toBe(current)
    expect(points[0]!.aid?.initialized).toBe(current ? false : undefined)
    expect(points[1]).toMatchObject({
      key: 102,
      position: [-2, 2, 3],
      rotation: [0, 90, 0],
      scale: [2, 1, 0.5],
      speed: 1.25,
      easeType: 30,
      connection: current ? 1 : 0,
      link: current,
      range: { offset: pointData.offset + 4 + stride, length: stride },
      aid: current
        ? {
            key: 902,
            position: [6, 2, 3],
            rotation: [0, 90, 0],
            scale: [2, 1, 0.5],
            initialized: true,
          }
        : null,
    })
  },
)

it('bounds paged point reads, checks the entire span and rejects stale or cancelled input', async () => {
  const file = memorySource(await routeScene('1.0.4.2', 350))
  const index = (await readStudio(file)).routeIndex.get(10)!
  const { pointData } = index
  const calls: [number, number][] = []
  const controls = await readRouteControls(
    {
      ...file,
      read(offset, length, signal) {
        calls.push([offset, length])
        return file.read(offset, length, signal)
      },
    },
    index,
  )
  expect(controls.points.at(-1)?.aid?.key).toBe(1250)
  expect(calls.length).toBeGreaterThan(1)
  for (const [offset, length] of calls) {
    expect(offset).toBeGreaterThanOrEqual(pointData.offset)
    expect(offset + length).toBeLessThanOrEqual(pointData.offset + pointData.length)
  }
  await expect(readRouteControls({ ...file, version: 'edited' }, index)).rejects.toThrow(
    'Source version',
  )
  await expect(readRouteControls(file, { ...index, count: 349 })).rejects.toThrow('point count')
  await expect(
    readRouteControls(file, {
      ...index,
      pointData: { ...pointData, length: pointData.length + 1 },
    }),
  ).rejects.toThrow('point count')
  await expect(
    readRouteControls(file, index, AbortSignal.abort(new Error('Stopped'))),
  ).rejects.toThrow('Stopped')
})

it('checks structural flags and color while indexing and point scalars on demand', async () => {
  const data = await routeScene('1.0.4.2')
  const { pointData } = (await readStudio(memorySource(data))).routeIndex.get(10)!
  for (const offset of [4, 40, 56]) {
    const bad = Buffer.from(data)
    bad.writeFloatLE(NaN, pointData.offset + 4 + offset)
    const source = memorySource(bad)
    const index = (await readStudio(source)).routeIndex.get(10)!
    await expect(readRouteControls(source, index)).rejects.toThrow('floating point')
  }
  for (const offset of [-2, -1, 0, 1, 2]) {
    const bad = Buffer.from(data)
    bad[pointData.offset + pointData.length + offset] = 2
    await expect(readStudio(memorySource(bad))).rejects.toThrow('flag')
  }
  for (const color of ['{"a":1e50}', '{"g":"1"}']) {
    await expect(readStudio(memorySource(await routeScene('1.0.4.2', 0, color)))).rejects.toThrow(
      'color',
    )
  }
})

it('resets the child hierarchy at the first orientation without rewriting guide values', async () => {
  const raw = await routeScene('1.0.4.2', 3)
  const { pointData } = (await readStudio(memorySource(raw))).routeIndex.get(10)!
  raw[pointData.offset + 4 + 94 + 92] = 0 // The second point starts with an uninitialized curve.
  const file = memorySource(raw)
  const scene = await readSceneAnimation(file)
  const controls = await readRouteControls(file, scene.routeIndex.get(10)!)
  const root = studioRoot(scene.objects[0]!, ['position', 'rotation'])
  expect(() => studioStoppedRoute(root, controls)).toThrow('requires playback')
  expect(() => studioRouteGuides(root, { ...controls, key: 42 })).toThrow('Stale')
  expect(() => studioRouteGuides(root, { ...controls, points: [] })).toThrow('Incomplete')
  const route = studioStoppedRoute(root, controls, 'reset')
  const rotation = studioRotation([0, 90, 0])
  expect(route.points[0]).toMatchObject({
    linked: false,
    initialized: false,
    point: {
      position: [0, 0, 0],
      rotation,
      localGuide: ['rotation'],
      guideOnly: { position: [-1, 2, 3], scale: [2, 1, 0.5] },
    },
    aid: { position: [5, 2, 3], rotation: [0, 0, 0, 1], guideOnly: { rotation } },
  })
  expect(route.points[1]).toMatchObject({
    linked: true,
    initialized: true,
    point: {
      position: [-2, 2, 3],
      rotation: [0, 0, 0, 1],
      localGuide: ['position'],
      guideOnly: { rotation },
    },
    aid: { position: [1, -1, -1.5], parent: route.points[1]!.point.id },
  })
  expect(controls.active).toBe(true)
  expect(controls.points[1]!.aid).toMatchObject({ position: [6, 2, 3], initialized: false })
  const tree = studioHierarchy(
    scene.objects,
    () => ['position', 'rotation'],
    undefined,
    (_, o) => (o.kind === 4 ? route : undefined),
  )
  expect(tree.unavailable).toEqual([])
  expect(tree.unmounted).toEqual([])
  expect(tree.mounts.at(-1)).toMatchObject({ id: 'object/11', parent: route.childRoot.id })
  const program = mountStudioMotion(
    studioMotion([], { sceneId: 'path', objects: scene.objects }),
    'path',
    tree.mounts,
  )
  const frame = createMotion(program).sample(createPlayback().current)
  expect(frame.issues).toEqual([])
  const childRoot = program.channels.get(route.childRoot.id)!
  expect(frame.value(childRoot.position)).toEqual([0, 0, 0])
  expect(frame.value(childRoot.rotation)).toEqual(rotation)
})

it('keeps initialized aids and gives legacy and empty routes their native runtime defaults', async () => {
  for (const [version, count] of [
    ['1.0.4.2', 2],
    ['1.0.0', 2],
    ['1.0.0', 0],
  ] as const) {
    const file = memorySource(await routeScene(version, count))
    const scene = await readStudio(file)
    const controls = await readRouteControls(file, scene.routeIndex.get(10)!)
    const root = studioRoot(scene.objects[0]!, [])
    const route = studioStoppedRoute(root, controls, controls.active ? 'reset' : 'load')
    if (!count) {
      expect(route.points).toHaveLength(1)
      expect(route.points[0]).toMatchObject({
        source: null,
        speed: 2,
        easeType: 21,
        connection: 0,
        aid: { position: [1, 1, 1] },
      })
      expect(route.childRoot.rotation).toEqual([0, 0, 0, 1])
      expect(controls.points).toEqual([])
    } else if (version === '1.0.0') {
      expect(route.points[1]!.aid.position).toEqual([1, 1, 1])
      expect(controls.points[1]!.aid).toBeNull()
    } else {
      expect(route.points[1]!.aid.position).toEqual([6, 2, 3])
    }
  }
})

async function straightRoute() {
  const file = memorySource(await routeScene('1.0.4.2'))
  const scene = await readStudio(file)
  const raw = await readRouteControls(file, scene.routeIndex.get(10)!)
  const points = raw.points.map((p, i) => ({
    ...p,
    speed: 9,
    easeType: 21,
    position: [0, 0, i * 3] as const,
  }))
  const controls = { ...raw, points, orient: 1 }
  const root = studioRoot(scene.objects[0]!, ['position', 'rotation'])
  return { scene, controls, root }
}

it('mounts the active path on its child root and seeks at exact fractional frame boundaries', async () => {
  const { scene, controls } = await straightRoute()
  const rate = rational(30000n, 1001n)
  const start = rational(9007199254740993n, 2n)
  const tree = studioHierarchy(
    scene.objects,
    () => ['position', 'rotation'],
    undefined,
    (root, o) =>
      o.kind === 4
        ? studioRouteMotion(root, controls, studioRouteSteps(34, rate, start))
        : undefined,
  )
  expect(tree.unavailable).toEqual([])
  const id = 'object/10/route/children'
  expect(tree.mounts.at(-1)).toMatchObject({ id: 'object/11', parent: id })
  const program = mountStudioMotion(
    studioMotion([], { sceneId: 'path', objects: scene.objects }),
    'path',
    tree.mounts,
  )
  const motion = createMotion(program)
  const player = createPlayback()
  const node = program.channels.get(id)!
  const seek = (i: bigint) => motion.sample(player.seekFrame(i, rate, start))
  const end = seek(33n)
  expect(end.value(node.position)).toEqual([0, 0, 3])
  expect(end.writer(node.position)).toMatchObject({ owner: 'StudioRoute', stage: 'motion' })
  expect(end.issues).toEqual([])
  expect(seek(-1n).value(node.rotation)).toEqual(studioRotation([0, 90, 0]))
  expect(seek(0n).value(node.rotation)).not.toEqual(seek(-1n).value(node.rotation))
  const midway = seek(16n).value(node.position)
  expect(midway).toEqual([0, 0, expect.closeTo(1.5015, 5)])
  expect(
    motion.sample(player.seekFrame(33n, rational(60000n, 1001n), start)).value(node.position),
  ).toEqual(midway)
  expect(seek(100n).value(node.position)).toEqual([0, 0, 3])
  expect(seek(16n).value(node.position)).toEqual(midway)
  const muted = createMotion(program, { muted: program.tracks.map((t) => t.id) })
  expect(muted.sample(player.current).value(node.position)).toEqual([0, 0, 0])
})

it('holds pauses and stops, restarts on command, and separates early and late orientation', async () => {
  const { controls, root } = await straightRoute()
  const commands = [
    undefined,
    'play',
    undefined,
    undefined,
    'pause',
    undefined,
    'resume',
    'stop',
    undefined,
    'play',
    undefined,
    undefined,
    'reset',
  ] as const
  const steps = commands.map((command, i) => ({
    time: frameTime(BigInt(i), 4),
    seconds: 0.25,
    ...(command && { command }),
  }))
  const saved = { ...controls, active: false }
  const early = studioRouteMotion(root, saved, steps, 'update').childRoot
  const late = studioRouteMotion(root, saved, steps).childRoot
  const at = (i: number) => late.route(steps[i]!.time)
  expect(early.route(steps[0]!.time).rotation).toEqual([0, 0, 0, 1])
  expect(at(0).rotation).toEqual(studioRotation([0, 90, 0]))
  expect(at(0).position).toEqual([0, 0, 0])
  expect(early.route(steps[1]!.time).rotation).toEqual(at(0).rotation)
  expect(at(1).rotation).not.toEqual(at(0).rotation)
  expect(at(3).position[2]).toBeCloseTo(0.75, 5)
  expect(at(5).position).toEqual(at(3).position)
  expect(at(5).rotation).toEqual(at(3).rotation)
  expect(at(6).position[2]).toBeCloseTo(1.5, 5)
  expect(at(8).position).toEqual(at(6).position)
  expect(at(9).position).toEqual([0, 0, 0])
  expect(at(11).position).toEqual(at(3).position)
  expect(at(12).rotation).toEqual(at(0).rotation)
  expect(at(12).position).toEqual(at(0).position)
  expect(() => studioRouteMotion(root, saved, [])).toThrow('Missing')
  expect(() => studioRouteMotion(root, saved, [steps[0]!, steps[0]!])).toThrow('increase')
  expect(() => studioRouteMotion(root, saved, steps.toReversed())).toThrow('increase')
  expect(() => studioRouteMotion({ ...root, parent: 'other' }, saved, steps)).toThrow('basis')
  expect(() => studioRouteMotion(root, saved, studioRouteSteps(0, 30))).toThrow('count')
})

it('copies a changing first guide on every late reset until an in-place stop releases it', async () => {
  const { controls, root } = await straightRoute()
  const first = studioRouteGuides(root, controls)[0]!.point
  const changed = studioRotation([0, 45, 0])
  const steps = Array.from(studioRouteSteps(9, 4)).map((s, i) => ({
    ...s,
    guides: new Map([
      [first.id, { ...first, rotation: i < 4 || i >= 6 ? first.rotation : changed }],
    ]),
    ...(i === 3 || i === 7
      ? { afterUpdate: 'reset' as const }
      : i === 5
        ? { afterUpdate: 'stop' as const }
        : {}),
  }))
  const early = studioRouteMotion(root, controls, steps, 'update').childRoot.route
  const late = studioRouteMotion(root, controls, steps).childRoot.route
  const at = (i: number) => steps[i]!.time
  expect(early(at(3)).position[2]).toBeCloseTo(1.5, 5)
  expect(late(at(3)).position).toEqual([0, 0, 0])
  expect(early(at(4)).rotation).toEqual(first.rotation)
  expect(late(at(4)).rotation).toEqual(changed)
  expect(late(at(6)).rotation).toEqual(changed)
  expect(early(at(7)).rotation).toEqual(changed)
  expect(late(at(7)).rotation).toEqual(first.rotation)
  expect(early(at(8)).rotation).toEqual(first.rotation)
})
