import { expect, it } from 'vitest'
import { readStudio } from '../../src/formats/studio'
import { readRouteControls } from '../../src/formats/studio/routes'
import { memorySource } from '../../src/io/source'
import { readTimeline } from '../../src/timeline'
import { createPlayback } from '../../src/timeline/playback'
import { studioMotion } from '../../src/timeline/studio'
import {
  beginStudioConstraints,
  studioSwitchPlayback,
} from '../../src/timeline/studioConstraintEdits'
import { mountStudioMotion, studioHierarchy } from '../../src/timeline/studioRig'
import { studioRouteMotion, studioRouteSteps } from '../../src/timeline/studioRouteMotion'
import { studioScenePlayback, type StudioSceneTick } from '../../src/timeline/studioScenePlayback'
import { studioTimelineClock } from '../../src/timeline/studioTimeline'
import { frameTime } from '../../src/timeline/time'
import { routeScene } from '../fixtures/route'

function track(index: number, x: number) {
  return (
    '<interpolable owner="Timeline" id="guideObjectPos" guideObjectPath="" objectIndex="' +
    index +
    '">' +
    '<keyframe time="0" valueX="' +
    x +
    '" valueY="0" valueZ="0"/>' +
    '<keyframe time="2" valueX="' +
    (x + 2) +
    '" valueY="0" valueZ="0"/></interpolable>'
  )
}

async function setup(pass: 'guides' | 'expressions', conflict = false) {
  const file = memorySource(await routeScene('1.0.4.2'))
  const scene = await readStudio(file)
  const controls = await readRouteControls(file, scene.routeIndex.get(10)!)
  const points = controls.points.map((p, i) => ({
    ...p,
    speed: 9,
    easeType: 21,
    position: [0, 0, i * 3] as const,
    rotation: [0, 0, 0] as const,
  }))
  const root = { ...scene.objects[0]!, position: [0, 0, 0] as const, rotation: [0, 0, 0] as const }
  const objects = [
    root,
    { ...root, kind: 3, key: 11, parent: 10 },
    { ...root, kind: 3, key: 12, position: [9, 0, 0] as const },
  ]
  const tree = studioHierarchy(
    objects,
    () => ['position', 'rotation'],
    undefined,
    (m, o) =>
      o.kind === 4
        ? studioRouteMotion(m, { ...controls, points, orient: 0 }, studioRouteSteps(8, 4))
        : undefined,
  )
  const xml =
    '<root>' +
    track(1, 0) +
    '<interpolable owner="NodesConstraints" id="constraintEnabled" parameter="5">' +
    '<keyframe time="0" value="true"/><keyframe time="0.53" value="false"/>' +
    '<keyframe time="0.78" value="true"/></interpolable>' +
    (conflict ? track(2, 2) : '') +
    '</root>'
  const { tracks } = readTimeline(new TextEncoder().encode(xml))
  const context = {
    sceneId: 'test',
    objects,
    constraints: [
      {
        uniqueLoadId: '5',
        parentObjectIndex: '1',
        childObjectIndex: '2',
        parentPath: '',
        childPath: '',
        enabled: 'true',
        position: 'true',
        rotation: 'false',
        scale: 'false',
        positionOffsetX: '0',
        positionOffsetY: '0',
        positionOffsetZ: '0',
      },
    ],
  }
  const bound = studioMotion(tracks, context)
  const program = mountStudioMotion(bound, 'test', tree.mounts, pass)
  expect(program.unbound).toEqual([])
  expect(program.constraintIssues).toEqual([])
  const player = createPlayback()
  const at = (n: number) => player.seekFrame(BigInt(n), 4)
  const clock = studioTimelineClock(2).play()
  const init = clock.frame(at(0))
  const start = studioSwitchPlayback(beginStudioConstraints(program, init), init)
  const dest = program.channels.get('object/12')!.position
  const path = program.channels.get('object/10/route/children')!.position
  return { at, clock, start, dest, path, context, tracks, controls, points, objects }
}

it.each(['guides', 'expressions'] as const)(
  'restores a running scene in native %s order',
  async (pass) => {
    const { objects, controls, points, context, dest, path, tracks } = await setup(pass)
    const ticks: StudioSceneTick[] = Array.from({ length: 27 }, (_, j) => ({
      time: frameTime(BigInt(j), 32),
      unscaledSeconds: 1 / 32,
    }))
    ticks[21] = { ...ticks[21]!, timeline: 'play' }
    ticks[23] = { ...ticks[23]!, timeline: 'pause' }
    ticks[24] = { ...ticks[24]!, timeline: { seek: 0.625 } }
    ticks[25] = { ...ticks[25]!, timeline: { seek: 0.625 } }
    ticks[26] = { ...ticks[26]!, timeline: { seek: 1 } }
    const scale = readTimeline(
      new TextEncoder().encode(
        '<root><interpolable owner="Timeline" id="timeScale"><keyframe time="0" value="0.5"/></interpolable></root>',
      ),
    )
    const source = {
      root: { timeScale: '2' },
      tracks: [...tracks, { ...scale.tracks[0]!, id: 'speed' }],
      objects,
    }
    const sequence = studioScenePlayback(source, ticks, {}, pass)
    const moving = objects.map((o) => (o.key === 11 ? { ...o, position: [4, 0, 0] as const } : o))
    const tree = studioHierarchy(
      moving,
      () => ['position', 'rotation'],
      undefined,
      (m, o) =>
        o.kind === 4
          ? studioRouteMotion(m, { ...controls, points, orient: 0 }, sequence.steps)
          : undefined,
    )
    const bound = studioMotion(source.tracks, context)
    const mounted = mountStudioMotion(bound, 'test', tree.mounts, pass)
    const rows = Array.from(sequence.replay(mounted))
    const expr = pass === 'expressions'
    expect(rows[7]!.constraints).toBeNull()
    expect(rows[7]!.frame.value(path)).toEqual([0, 0, expect.closeTo(18 / 32, 5)])
    expect(rows[8]!.constraints?.state.originals.get('nodesConstraints/5')?.position).toEqual([
      9, 0, 0,
    ])
    expect(rows[8]!.update.value(dest)).toEqual([9, 0, 0])
    expect(rows[8]!.frame.value(dest)).toEqual(
      expr ? [4, 0, expect.closeTo(21 / 32, 5)] : [9, 0, 0],
    )
    expect(rows[9]!.update.value(dest)).toEqual([4, 0, expect.closeTo(21 / 32, 5)])
    expect(rows[19]!.step.clock).toBeNull()
    expect(rows[20]!.step.at.scale).toBe(2)
    expect(rows[20]!.step.seconds).toBe(1 / 32)
    expect(rows[21]!.step.seconds).toBe(2 / 32)
    const src = mounted.channels.get('object/11')!.position
    expect(rows[21]!.update.value(src)).toEqual([4, 0, 0])
    expect(rows[21]!.frame.value(src)).toEqual([expr ? 0 : 4, 0, 0])
    expect(rows[22]!.step.seconds).toBe((expr ? 0.5 : 2) / 32)
    expect(rows[22]!.step.at.scale).toBe(0.5)
    expect(rows[23]!.step.clock?.playing).toBe(false)
    expect(rows[24]!.frame.value(dest)).toEqual([9, 0, 0])
    expect(rows[25]!.step.seek).toBeUndefined()
    expect(rows[26]!.command.value(dest)).toEqual([9, 0, 0])
    expect(rows[26]!.frame.writer(dest)?.owner).toBe(expr ? 'NodesConstraints' : undefined)
    expect(Array.from(sequence.replay(mounted), (s) => s.frame.value(dest))).toEqual(
      rows.map((s) => s.frame.value(dest)),
    )
  },
)

it('keeps source order independent of the display rate and rejects premature plugin commands', () => {
  const source = { root: {}, tracks: [] }
  const tick = { time: frameTime(0n, 24), unscaledSeconds: 0.5, now: 1 }
  expect(() => studioScenePlayback(source, [])).toThrow('Missing')
  expect(() => studioScenePlayback(source, [tick, tick])).toThrow('increase')
  expect(() =>
    studioScenePlayback(source, [tick, { ...tick, time: frameTime(1n, 24), now: 0.25 }]),
  ).toThrow('clock')
  expect(() => studioScenePlayback(source, [{ ...tick, timeline: 'play' }])).toThrow('loaded')
})

it.each(['guides', 'expressions'] as const)(
  'uses the right route pose at the %s pass',
  async (pass) => {
    const { at, clock, start, dest, path } = await setup(pass)
    const held = clock.update(0.5).pause()
    const sample = held.frame(at(2))
    const tick = start.advanceNative(sample)
    expect(tick.guides.value(path)).toEqual([0, 0, 0])
    expect(tick.update.value(path)).toEqual([0, 0, expect.closeTo(0.75, 5)])
    expect(tick.update.value(dest)).toEqual([0.5, 0, 0])
    expect(tick.frame.value(dest)).toEqual([
      0.5,
      0,
      expect.closeTo(pass === 'guides' ? 0 : 0.75, 5),
    ])
    const next = tick.advanceNative(held.update(1).frame(at(3)))
    expect(next.frame.value(path)).toEqual([0, 0, expect.closeTo(1.5, 5)])
    expect(next.frame.value(dest)).toEqual([
      0.5,
      0,
      expect.closeTo(pass === 'guides' ? 0.75 : 1.5, 5),
    ])
    expect(next.frame.writer(dest)?.id).toBe('nodesConstraints/5')
    expect(start.advanceNative(sample).frame.value(dest)).toEqual(tick.frame.value(dest))
    expect(next.frame.issues).toEqual([])
  },
)

it.each(['guides', 'expressions'] as const)(
  'restores and reenables between callbacks in %s',
  async (pass) => {
    const { at, clock, start, dest } = await setup(pass)
    const disabled = clock.update(0.5).seek(0.53)
    const first = start.advanceNative(clock.update(0.5).frame(at(2)), disabled.frame(at(2)))
    expect(first.update.value(dest)).toEqual([0.5, 0, 0])
    expect(first.command.value(dest)).toEqual([9, 0, 0])
    expect(first.frame.value(dest)).toEqual([9, 0, 0])
    expect(first.changes).toMatchObject([{ enabled: false }])
    const enabled = disabled.seek(0.875)
    const next = first.advanceNative(disabled.frame(at(3)), enabled.frame(at(3)))
    expect(next.changes).toMatchObject([{ enabled: true }])
    expect(next.command.value(dest)).toEqual([9, 0, 0])
    expect(next.frame.value(dest)).toEqual(
      pass === 'guides' ? [9, 0, 0] : [0.875, 0, expect.closeTo(1.5, 5)],
    )
    expect(() => first.advanceNative(disabled.frame(at(3)), enabled.frame(at(4)))).toThrow(
      'source frame',
    )
  },
)

it.each(['guides', 'expressions'] as const)(
  'keeps a direct seek write until the next %s solve',
  async (pass) => {
    const { at, clock, start, dest } = await setup(pass, true)
    const atUpdate = clock.update(0.5)
    const seek = atUpdate.seek(1)
    const tick = start.advanceNative(atUpdate.frame(at(2)), seek.frame(at(2)))
    expect(tick.update.writer(dest)?.owner).toBe('NodesConstraints')
    expect(tick.command.writer(dest)?.owner).toBe('Timeline')
    expect(tick.command.value(dest)).toEqual([3, 0, 0])
    expect(tick.frame.value(dest)).toEqual(
      pass === 'guides' ? [3, 0, 0] : [1, 0, expect.closeTo(0.75, 5)],
    )
    const next = tick.advanceNative(seek.pause().frame(at(3)))
    expect(next.frame.writer(dest)?.owner).toBe('NodesConstraints')
  },
)
