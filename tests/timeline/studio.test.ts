import { expect, it } from 'vitest'
import { decimalTime, readTimeline } from '../../src/timeline'
import { createMotion } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import { studioMotion } from '../../src/timeline/studio'

function tracks(data: string) {
  return readTimeline(new TextEncoder().encode('<root>' + data + '</root>')).tracks
}

function context(generation = 1, slot = 4) {
  const rig = {
    generation,
    bodyPaths: ['arm/wrist'],
    headPaths: ['head/ear'],
    gazeParents: [],
    workSlots: [{ path: 'arm/wrist', slot }],
  }
  return {
    sceneId: 'shot',
    objects: [
      { key: 25, kind: 0 },
      { key: 10, kind: 1 },
    ],
    rigs: new Map([[25, rig]]),
    constraints: [
      {
        uniqueLoadId: '17',
        parentObjectIndex: '0',
        childObjectIndex: '1',
        parentPath: '',
        childPath: 'arm/wrist',
      },
    ],
  }
}

it('keeps the work target, backing joint and direct plugin override separate on a replacement', () => {
  const data = tracks(
    '<interpolable owner="Timeline" id="guideObjectPos" objectIndex="1" guideObjectPath="wrist(work)">' +
      '<keyframe time="2" valueX="2" valueY="0" valueZ="-1"/>' +
      '<keyframe time="1" valueX="0" valueY="1" valueZ="0">' +
      '<curveKeyframe time="0" value="0" inTangent="0" outTangent="8"/>' +
      '<curveKeyframe time="1" value="1" inTangent="0" outTangent="0"/></keyframe></interpolable>' +
      '<interpolable owner="Timeline" id="guideObjectRot" objectIndex="1" guideObjectPath="arm/wrist">' +
      '<keyframe time="1" valueX="0" valueY="0" valueZ="0" valueW="1"/>' +
      '<keyframe time="2" valueX="0" valueY="0" valueZ="1" valueW="0"/></interpolable>' +
      '<interpolable owner="KKPE" id="boneScale" objectIndex="1" parameter="head/ear">' +
      '<keyframe time="0" valueX="1" valueY="1" valueZ="0.8"/></interpolable>',
  )
  const bound = studioMotion(data, context())
  expect(bound.issues).toEqual([])
  const [work, body, head] = [...bound.targets.values()]
  expect(work).toMatchObject({ kind: 'work', objectKey: 25, generation: 1, slot: 4 })
  expect(body).toMatchObject({ kind: 'body', slot: null })
  const next = studioMotion(data, context(2, 7))
  expect(next.targets.get('track/0')).toMatchObject({ id: work!.id, generation: 2, slot: 7 })
  const frame = createPlayback().seek(decimalTime('1.5'))
  const sample = createMotion(bound).sample(frame)
  expect(sample.value(work!.id)).toEqual([3, -0.5, -1.5])
  expect(sample.value(body!.id)).toEqual([0, 0, Math.sin(Math.PI / 4), Math.cos(Math.PI / 4)])
  expect(sample.writer(head!.id)).toMatchObject({
    stage: 'override',
    owner: 'KKPE',
    value: [1, 1, 0.8],
  })
  expect(data[0]!.keys[0]!.sourceTime).toBe('2')
})

it('steps expression choices and constraint switches at the exact key and respects disabled tracks', () => {
  const data = tracks(
    '<interpolable owner="NodesConstraints" id="constraintEnabled" parameter="17">' +
      '<keyframe time="0" value="true"/><keyframe time="1" value="0"/></interpolable>' +
      '<interpolable owner="Timeline" id="characterEyes" objectIndex="1">' +
      '<keyframe time="0" value="1"/><keyframe time="1" value="5"/></interpolable>' +
      '<interpolable owner="Timeline" id="characterEyesOpen" objectIndex="1" enabled="false">' +
      '<keyframe time="0" value="0.5"/></interpolable>',
  )
  const bound = studioMotion(data, context())
  const [gate, eyes, open] = bound.tracks.map((t) => t.target)
  expect(bound.endpoints[0]).toMatchObject({
    loadId: 17,
    parent: { target: { objectKey: 10 } },
    child: { target: { objectKey: 25 } },
  })
  const program = createMotion({
    tracks: bound.tracks,
    base: new Map([['source', 7]]),
    constraints: [
      { id: 'copy', owner: 'link', source: 'source', target: 'output', gate: gate!, priority: 1 },
    ],
  })
  const at = (s: string) => program.sample(createPlayback().seek(decimalTime(s)))
  const a = at('0.999999999999999999')
  expect(a.value(eyes!)).toBe(1)
  expect(a.value(open!)).toBeUndefined()
  expect(a.value('output')).toBe(7)
  const b = at('1')
  expect(b.value(eyes!)).toBe(5)
  expect(b.value('output')).toBeUndefined()
  expect(b.issues).toEqual([])
})

it('isolates malformed, unresolved and ambiguous records without losing the source', () => {
  const data = tracks(
    '<interpolable owner="Timeline" id="timeScale"><keyframe time="0" value="1"/></interpolable>' +
      '<interpolable owner="Timeline" id="cameraFOV"><keyframe time="0" value="20"/><keyframe time="0.0" value="30"/></interpolable>' +
      '<interpolable owner="KKPE" id="bonePos" objectIndex="1" parameter="arm/wrist"><keyframe time="0" valueX="2"/></interpolable>' +
      '<interpolable owner="Timeline" id="objectEnabled" objectIndex="0"><keyframe time="0" value="maybe"/></interpolable>' +
      '<interpolable owner="Other" id="bonePos" objectIndex="1"/>' +
      '<interpolable owner="Timeline" id="itemAlpha" objectIndex="0"><keyframe time="0" value="0.4"/></interpolable>',
  )
  const bound = studioMotion(data, context())
  expect(bound.tracks.map((t) => t.id)).toEqual(['track/5'])
  expect(bound.issues.map((i) => i.track)).toEqual(data.slice(1, 5))
  expect(bound.issues.map((i) => i.reason)).toEqual([
    'Ambiguous property records at one instant',
    'Invalid valueY at track/2/key/0',
    'Invalid switch at track/3/key/0',
    'Unsupported target for Other / bonePos',
  ])
})
