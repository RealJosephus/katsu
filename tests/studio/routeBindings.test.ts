import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectScene, readSceneAnimation } from '../../src/document/scene'
import { writeStudio } from '../../src/formats/studio/extension'
import { readRouteControls } from '../../src/formats/studio/routes'
import { snapshot } from '../../src/io/patch'
import { blobSource } from '../../src/io/source'
import { createMotion } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import { studioMotion } from '../../src/timeline/studio'
import { mountStudioMotion, studioHierarchy } from '../../src/timeline/studioRig'
import { studioStoppedRoute } from '../../src/timeline/studioRoute'
import { studioTimelineClock } from '../../src/timeline/studioTimeline'
import { studioTargets } from '../../src/timeline/targets'
import { routeScene } from '../fixtures/route'

const point = 'p_RoutePoint'
const aid = point + '/Aid'

async function open(count: number) {
  const file = await routeScene('1.0.4.2', count)
  const sceneInfo = `<root>
    <interpolable owner="Timeline" id="guideObjectRot" objectIndex="0" guideObjectPath="${point}">
      <keyframe time="0" valueX="0" valueY="0" valueZ="0" valueW="1"/>
    </interpolable>
    <interpolable owner="Timeline" id="guideObjectPos" objectIndex="0" guideObjectPath="${aid}">
      <keyframe time="0" valueX="3" valueY="4" valueZ="5"/>
    </interpolable>
    <interpolable owner="Timeline" id="guideObjectPos" objectIndex="0" guideObjectPath="${point}">
      <keyframe time="0" valueX="7" valueY="8" valueZ="9"/>
    </interpolable>
  </root>`
  const constraints = `<constraints version="1.2.1.5">
    <constraint uniqueLoadId="4" parentObjectIndex="0" parentPath="${aid}" childObjectIndex="2"
      childPath="" enabled="true" position="true" rotation="false" scale="false"
      positionOffsetX="0.5" positionOffsetY="0" positionOffsetZ="-1"/>
  </constraints>`
  const first = await writeStudio(snapshot(new Blob([Uint8Array.from(file)])), {
    folders: [{ key: 1000, name: 'Follower' }],
    plugin: { name: 'nodesConstraints', value: encode([0, { constraints }]) },
  })
  const copy = await writeStudio(snapshot(first), {
    plugin: { name: 'timeline', value: encode([0, { sceneInfo }]) },
  })
  return blobSource(copy)
}

it.each([0, 1, 3])(
  'reloads shared guide and constraint paths on the start of %i saved points',
  async (count) => {
    const file = await open(count)
    const scene = await readSceneAnimation(file)
    const inspection = await inspectScene(file)
    for (const sections of [scene.sections, inspection.sections])
      expect(sections.filter((s) => s.includes('Shared plugin paths'))).toHaveLength(
        count > 1 ? 1 : 0,
      )
    expect(
      inspection.trackLinks.every((link) => link.bound && link.target.includes('routeStart')),
    ).toBe(true)
    const controls = await readRouteControls(file, scene.routeIndex.get(10)!)
    const tree = studioHierarchy(
      scene.objects,
      () => ['position', 'rotation'],
      undefined,
      (m, o) => (o.kind === 4 ? studioStoppedRoute(m, controls, 'reset') : undefined),
    )
    const bound = studioMotion(scene.tracks, { ...scene, sceneId: 'test' })
    const program = mountStudioMotion(bound, 'test', tree.mounts)
    expect(program.unbound).toEqual([])
    expect(program.constraintIssues).toEqual([])
    expect(program.guideOnly).toMatchObject([
      { mount: 'object/10/route/point/0', axis: 'position' },
    ])
    const motion = createMotion(program)
    const clock = studioTimelineClock(2)
    const at = createPlayback().current
    const rest = motion.sample(clock.seek(0).frame(at))
    const frame = motion.sample(clock.seek(1).frame(at))
    expect(frame.issues).toEqual([])
    const start = program.channels.get('object/10/route/point/0')!
    const child = program.channels.get('object/10/route/children')!
    expect(rest.value(child.rotation)).toEqual(rest.value(start.rotation))
    expect(frame.value(start.position)).toEqual([0, 0, 0])
    expect(frame.value(program.guideOnly[0]!.target)).toEqual([7, 8, 9])
    expect(frame.value(child.rotation)).toEqual([0, 0, 0, 1])
    expect(frame.value(program.channels.get('object/1000')!.position)).toEqual([3.5, 4, 4])
    if (count > 1) {
      const second = program.channels.get('object/10/route/point/1/aid')!
      expect(frame.value(second.position)).toEqual([6, 2, 3])
      expect(frame.writer(second.position)).toBeUndefined()
    }
  },
)

it('rejects invented point indices, suffix matches and paths on other kinds', () => {
  const { resolve } = studioTargets({
    sceneId: 'test',
    objects: [
      { key: 3, kind: 4 },
      { key: 4, kind: 3 },
    ],
  })
  for (const [objectIndex, guideObjectPath] of [
    ['0', 'prefix/' + aid],
    ['0', point + '/2'],
    ['1', point],
  ] as const) {
    expect(
      resolve({
        owner: 'Timeline',
        channel: 'guideObjectPos',
        attributes: { objectIndex, guideObjectPath },
      }),
    ).toMatchObject({ status: 'unbound' })
  }
})
