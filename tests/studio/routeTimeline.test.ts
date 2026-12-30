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
import { studioTimelineClock } from '../../src/timeline/studioTimeline'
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
  const bound = studioMotion(tracks, {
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
  })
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
  return { at, clock, start, dest, path }
}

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
