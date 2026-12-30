import { expect, it } from 'vitest'
import { readActorControls } from '../../src/formats/studio/controls'
import { readStudio } from '../../src/formats/studio'
import { memorySource } from '../../src/io/source'
import { createMotion } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import { studioPartitions, studioWorkControls } from '../../src/timeline/studioControls'
import { mountStudioMotion, studioRoot } from '../../src/timeline/studioRig'
import { studioMotion } from '../../src/timeline/studio'
import { readTimeline } from '../../src/timeline'
import { sampleControls } from '../fixtures/controls'

const bytes = sampleControls()
const source = memorySource(bytes)
const bodyPaths = Array.from({ length: 13 }, (_, i) => 'body/control' + i)
const rig = {
  generation: 3,
  headPaths: [],
  gazeParents: [],
  bodyPaths,
  workSlots: bodyPaths.map((path, slot) => ({ path, slot })),
}

it('indexes hidden control keys and reads only the two ranges of the selected actor', async () => {
  const scene = await readStudio(source)
  expect(scene.nextKey).toBe(556)
  const index = scene.controlIndex.get(42)!
  const reads: number[] = []
  const actor = await readActorControls(
    {
      ...source,
      async read(offset, length) {
        reads.push(length)
        return source.read(offset, length)
      },
    },
    index,
  )
  expect(reads).toEqual([8 + 15 * 44, 108])
  expect(actor).toMatchObject({
    key: 42,
    mode: 0,
    animation: { id: 33 },
    hands: [0, 2],
    mouth: 0.375,
    lipSync: true,
    gaze: { key: 555, position: [0, -1, 0] },
    speed: 1.5,
    pattern: 2.5,
  })
  expect(actor.bones.get(3)).toEqual({
    key: 103,
    position: [3, -0.25, 2],
    rotation: [0, 30, 0],
    scale: [1, 1, 1],
  })
  expect(actor.targets.get(3)!.key).toBe(203)
  expect(actor.expression).toEqual([true, false, false, false, false, false, false, false])
  expect(studioPartitions(actor)).toEqual({ fk: 128 | 1 | 1024, ik: 4 | 16 })
  const disabled = { ...actor, fk: { ...actor.fk, enabled: false } }
  expect(studioPartitions(disabled)).toEqual({ fk: 0, ik: 20 })
})

it('maps saved limb IDs to solver slots, rotates only extremities and preserves inactive control data', async () => {
  const scene = await readStudio(source)
  const saved = await readActorControls(source, scene.controlIndex.get(42)!)
  const root = studioRoot(scene.objects[0]!, [], 3)
  const work = studioWorkControls(root, rig, saved)
  expect(work.issues).toEqual([])
  expect(work.bindings.map((b) => b.key)).toEqual([
    200, 201, 204, 207, 210, 203, 206, 209, 212, 202, 205, 208, 211,
  ])
  expect(work.bindings.filter((b) => b.active).map((b) => b.slot)).toEqual([1, 3, 5, 7, 9, 11])
  expect(
    work.mounts.filter((m) => m.localGuide?.includes('rotation')).map((m) => m.address!.slot),
  ).toEqual([5, 6, 7, 8])
  expect(work.mounts[5]!.position).toEqual([3, -0.25, 2])
  expect(work.mounts[9]!.position).toEqual([2, -0.25, 2])
  expect(work.mounts[10]!.position).toEqual([5, -0.25, 2])
  const tracks = readTimeline(
    new TextEncoder().encode(
      '<root>' +
        '<interpolable owner="Timeline" id="guideObjectRot" objectIndex="0" guideObjectPath="control5(work)">' +
        '<keyframe time="0" valueX="1" valueY="0" valueZ="0" valueW="0"/></interpolable>' +
        '<interpolable owner="Timeline" id="guideObjectRot" objectIndex="0" guideObjectPath="control9(work)">' +
        '<keyframe time="0" valueX="0" valueY="1" valueZ="0" valueW="0"/></interpolable></root>',
    ),
  ).tracks
  const bound = studioMotion(tracks, {
    sceneId: 'shot',
    objects: scene.objects,
    rigs: new Map([[42, rig]]),
  })
  const program = mountStudioMotion(bound, 'shot', [root, ...work.mounts])
  expect(program.unbound).toEqual([{ id: 'track/1', reason: 'Missing local guide for rotation' }])
  const sample = createMotion(program).sample(createPlayback().current)
  expect(sample.value(program.channels.get(work.mounts[5]!.id)!.rotation)).toEqual([1, 0, 0, 0])
  expect(() => studioWorkControls(root, { ...rig, generation: 4 }, saved)).toThrow(
    'Stale Studio actor',
  )
  const missing = new Map(saved.targets)
  missing.delete(3)
  missing.set(90, saved.targets.get(9)!)
  const unavailable = studioWorkControls(root, rig, { ...saved, targets: missing })
  expect(unavailable.issues).toEqual([
    { slot: 5, savedId: 3, reason: 'Missing saved work target' },
    { savedId: 90, reason: 'Unregistered work target' },
  ])
  expect(unavailable.bindings.some((b) => b.slot === 5)).toBe(false)
})

it('rejects stale range references, duplicate slots, truncated data and non-finite target values', async () => {
  const index = (await readStudio(source)).controlIndex.get(42)!
  await expect(readActorControls(memorySource(bytes), index)).rejects.toThrow(
    'Source version changed',
  )
  await expect(
    readActorControls(source, { ...index, settings: { ...index.settings, length: 105 } }),
  ).rejects.toThrow('Invalid Studio control ranges')
  for (const damage of ['duplicate', 'invalid'] as const) {
    const copy = Buffer.from(bytes)
    if (damage === 'duplicate') copy.writeInt32LE(3, index.controls.offset + 48)
    else copy.writeFloatLE(NaN, index.controls.offset + 12)
    const input = memorySource(copy)
    const next = await readStudio(input)
    await expect(readActorControls(input, next.controlIndex.get(42)!)).rejects.toThrow(
      damage === 'duplicate' ? 'Duplicate Studio control' : 'Invalid Studio control value',
    )
  }
})
