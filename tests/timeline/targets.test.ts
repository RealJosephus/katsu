import { encode } from '@msgpack/msgpack'
import { expect, test } from 'vitest'
import {
  isTimeScale,
  readTimeline,
  timeScaleSampler,
  verifyTimeline,
  writeTimeline,
} from '../../src/timeline'
import {
  readConstraintPlugin,
  studioTargets,
  type CharacterRig,
  type TargetResult,
} from '../../src/timeline/targets'

const objects = [
  { key: 43, kind: 0 },
  { key: 7, kind: 1 },
  { key: 25, kind: 0 },
]
const rig: CharacterRig = {
  generation: 1,
  bodyPaths: ['base/head', 'base/arm', 'base/arm/control'],
  headPaths: ['base/head/brow'],
  gazeParents: ['base/head'],
  workSlots: [{ path: 'base/arm/control', slot: 0 }],
}
function input(profile: CharacterRig = rig) {
  return {
    sceneId: 'stage',
    objects,
    rigs: new Map([
      [25, profile],
      [43, profile],
    ]),
  }
}

function track(channel: string, attributes: Record<string, string>, owner = 'Timeline') {
  return { owner, channel, attributes }
}
function guide(path: string, objectIndex = '1') {
  return track('guideObjectPos', { objectIndex, guideObjectPath: path })
}
function target(result: TargetResult) {
  if (result.status === 'unbound') throw new Error(result.message)
  return result.target
}

test('native object indices refer to sorted dictionary keys, including non-character objects', () => {
  const text =
    '<root><interpolable id="guideObjectPos" owner="Timeline" objectIndex="1" guideObjectPath="control(work)" /></root>'
  const row = readTimeline(new TextEncoder().encode(text)).tracks[0]!
  const lookup = studioTargets(input())
  const work = target(lookup.resolve(row))
  expect(work).toMatchObject({ kind: 'work', objectKey: 25, slot: 0, generation: 1 })
  expect(objects.map((o) => o.key)).toEqual([43, 7, 25])
  expect(target(lookup.resolve(guide('base/arm/control')))).toMatchObject({
    kind: 'body',
    objectKey: 25,
    slot: null,
  })
  expect(target(lookup.resolve(guide('control(work)', '2'))).id).not.toBe(work.id)
  expect(lookup.resolve(guide('control(work)', '0'))).toMatchObject({
    status: 'unbound',
    reason: 'missing',
  })
  expect(lookup.resolve(guide('control(work)', '347'))).toMatchObject({
    status: 'unbound',
    reason: 'missing',
  })
})

test('replacing a rig refreshes its backing control without losing the source identity', () => {
  const row = guide('control(work)')
  const first = target(studioTargets(input()).resolve(row))
  const next = studioTargets({
    ...input({ ...rig, generation: 2, workSlots: [{ path: 'base/arm/control', slot: 4 }] }),
    objects: objects.toReversed(),
  })
  expect(target(next.resolve(row))).toMatchObject({
    id: first.id,
    objectKey: 25,
    generation: 2,
    slot: 4,
  })
  expect(target(studioTargets({ ...input(), sceneId: 'copy' }).resolve(row)).id).not.toBe(first.id)
  expect(studioTargets({ objects, sceneId: 'stage' }).resolve(row)).toMatchObject({
    status: 'unbound',
    reason: 'missing',
  })
  expect(studioTargets(input({ ...rig, workSlots: [] })).resolve(row)).toMatchObject({
    status: 'unbound',
    reason: 'missing',
  })
})

test('missing paths are distinct from an explicitly empty root path', () => {
  const lookup = studioTargets(input())
  expect(target(lookup.resolve(guide(''))).kind).toBe('root')
  for (const row of [
    track('guideObjectPos', { objectIndex: '1' }),
    track('bonePos', { objectIndex: '1', parameter: '' }, 'KKPE'),
    guide('wrong/arm'),
    guide('arm'),
    guide('wrong/control(work)'),
    guide('arm(work)'),
    guide('base/arm/Look At Target'),
  ])
    expect(lookup.resolve(row)).toMatchObject({ status: 'unbound', reason: 'missing' })
  expect(target(lookup.resolve(guide('base/head/Look At Target')))).toMatchObject({
    kind: 'gaze',
    objectKey: 25,
  })
})

test('duplicate backing paths, slot names and slot numbers cannot choose a target by accident', () => {
  const both = { ...rig, bodyPaths: [...rig.bodyPaths, 'other/control'] }
  const profiles = [
    { ...rig, bodyPaths: [...rig.bodyPaths, 'base/arm/control'] },
    { ...both, workSlots: [...rig.workSlots, { path: 'other/control', slot: 1 }] },
    { ...rig, workSlots: [...rig.workSlots, { path: 'base/arm', slot: 0 }] },
  ]
  for (const profile of profiles) {
    expect(studioTargets(input(profile)).resolve(guide('control(work)'))).toMatchObject({
      status: 'unbound',
      reason: 'ambiguous',
    })
  }
  const lookup = studioTargets(input({ ...rig, headPaths: ['base/arm'] }))
  expect(lookup.resolve(guide('base/arm'))).toMatchObject({
    status: 'unbound',
    reason: 'ambiguous',
  })
  expect(() => studioTargets({ ...input(), objects: [objects[0]!, objects[0]!] })).toThrow(
    /ambiguous/,
  )
})

test('owner-specific channels keep face controls, physical settings, head bones and clocks separate', () => {
  const lookup = studioTargets(input())
  const actor = { objectIndex: '1' }
  const head = track('boneScale', { ...actor, parameter: 'base/head/brow' }, 'KKPE')
  expect(target(lookup.resolve(head)).kind).toBe('head')
  expect(studioTargets(input({ ...rig, headPaths: [] })).resolve(head)).toMatchObject({
    status: 'unbound',
    reason: 'missing',
  })
  expect(target(lookup.resolve(track('leftBoobGravity', actor, 'KKPE'))).kind).toBe('physics')
  expect(target(lookup.resolve(track('characterEyesOpen', actor))).kind).toBe('expression')
  expect(target(lookup.resolve(track('objectAnimationSpeed', actor))).kind).toBe('clock')
  expect(target(lookup.resolve(track('timeScale', {})))).toMatchObject({
    kind: 'global',
    objectKey: null,
  })
  expect(target(lookup.resolve(track('cameraFOV', {}))).kind).toBe('camera')
  for (const row of [
    track('timeScale', actor),
    track('timeScale', {}, 'Other'),
    { ...head, owner: 'Timeline' },
    track('guideObjectPos', { ...actor, parameter: 'base/arm', guideObjectPath: '' }),
    guide('', '-1'),
    guide('', ''),
    guide('', '0x1'),
    guide('', '1.0'),
  ])
    expect(lookup.resolve(row).status).toBe('unbound')
})

const row =
  '<constraint uniqueLoadId="7" parentObjectIndex="0" parentPath="" childObjectIndex="1" childPath="base/head/Look At Target" />'
const document = (entries: string) => '<constraints version="1.2.1">' + entries + '</constraints>'
const plugin = (entries: string) => encode([0, { constraints: document(entries) }])
const enabled = track('constraintEnabled', { parameter: '7' }, 'NodesConstraints')

test('binds the zero-based switch and root endpoints saved by NodesConstraints 1.2.1.5', () => {
  const body =
    '<constraints version="1.2.1.5"><constraint enabled="true" parentObjectIndex="0" parentPath="" ' +
    'childObjectIndex="1" childPath="" uniqueLoadId="0" position="true" positionOffsetX="0" ' +
    'positionOffsetY="1" positionOffsetZ="0" rotation="false" scale="false" alias="Follow"/></constraints>'
  const constraints = readConstraintPlugin(encode([0, { constraints: body }]))
  expect(constraints).toMatchObject([{ uniqueLoadId: '0', alias: 'Follow', positionOffsetY: '1' }])
  const lookup = studioTargets({ ...input(), constraints })
  expect(lookup.constraints).toMatchObject([
    {
      loadId: 0,
      parent: { status: 'bound', target: { kind: 'root', objectKey: 7 } },
      child: { status: 'bound', target: { kind: 'root', objectKey: 25 } },
    },
  ])
  expect(
    target(lookup.resolve(track('constraintEnabled', { parameter: '0' }, 'NodesConstraints'))),
  ).toMatchObject({ kind: 'constraint', path: '0' })
})

test('constraint parameters refer to a unique load ID, independently of array order', () => {
  const constraints = readConstraintPlugin(plugin('<ignored>' + row + '</ignored>' + row))
  const lookup = studioTargets({ ...input(), constraints })
  expect(lookup.constraints).toHaveLength(1)
  expect(lookup.constraints[0]).toMatchObject({
    loadId: 7,
    parent: { status: 'bound', target: { objectKey: 7, kind: 'root' } },
    child: { status: 'bound', target: { objectKey: 25, kind: 'gaze' } },
  })
  expect(target(lookup.resolve(enabled))).toMatchObject({
    kind: 'constraint',
    objectKey: null,
    path: '7',
  })
  expect(
    lookup.resolve(track('constraintEnabled', { parameter: '0' }, 'NodesConstraints')).status,
  ).toBe('unbound')
})

test('missing endpoints, absent references and duplicate constraint IDs fail locally', () => {
  const lookup = (body: string) =>
    studioTargets({ ...input(), constraints: readConstraintPlugin(plugin(body)) })
  expect(lookup(row + row).resolve(enabled)).toMatchObject({
    status: 'unbound',
    reason: 'ambiguous',
  })
  for (const body of [
    '',
    row.replace(' parentPath=""', ''),
    row.replace('childObjectIndex="1"', 'childObjectIndex="99"'),
    row.replace('base/head', 'wrong'),
  ]) {
    const resolver = lookup(body)
    expect(resolver.resolve(enabled)).toMatchObject({ status: 'unbound', reason: 'missing' })
    expect(target(resolver.resolve(guide('base/arm'))).kind).toBe('body')
  }
})

test('rejects unknown constraint versions, doctypes, nested decoys and trailing plugin bytes', () => {
  for (const record of [
    encode([1, { constraints: document(row) }]),
    encode([0, { constraints: '<constraints version="2"/>' }]),
    encode([0, { constraints: '<constraints version="1.2.1.6"/>' }]),
    encode([0, { constraints: '<other version="1.2.1.5"/>' }]),
    encode([0, { constraints: '<!DOCTYPE constraints>' + document(row) }]),
    encode([0, { data: { constraints: document(row) } }]),
    encode([0, { constraints: 42 }]),
    new Uint8Array([...plugin(row), 0]),
  ])
    expect(() => readConstraintPlugin(record)).toThrow()
})

test.each(['objectIndex="0"', 'objectIndex=""', 'guideObjectPath=""', 'parameter="0"'])(
  'keeps a conflicting timeScale with %s opaque beside the global clock',
  (scope) => {
    const row = (attributes: string, value: string) =>
      '<interpolable owner="Timeline" id="timeScale" ' +
      attributes +
      '><keyframe time="1" value="' +
      value +
      '"/></interpolable>'
    const xml = (value: string) =>
      new TextEncoder().encode('<root>' + row(scope, '2') + row('', value) + '</root>')
    const inputBytes = xml('1')
    const doc = readTimeline(inputBytes)
    const scoped = doc.tracks[0]!
    const global = doc.tracks[1]!
    const lookup = studioTargets(input())
    expect(doc.tracks.filter(isTimeScale)).toEqual([global])
    expect(lookup.resolve(scoped)).toMatchObject({ status: 'unbound', reason: 'invalid' })
    expect(target(lookup.resolve(global)).kind).toBe('global')
    const id = scoped.keys[0]!.id
    const invalid = new Map([[id, 3]])
    expect(() => doc.edit(id, 3)).toThrow(/channel/)
    expect(() => timeScaleSampler(scoped)).toThrow(/timeScale/)
    expect(() => writeTimeline(inputBytes, invalid)).toThrow(/unsupported/)
    expect(() => verifyTimeline(inputBytes, inputBytes, invalid)).toThrow(/unsupported/)
    const valid = new Map([[global.keys[0]!.id, 0.5]])
    const output = writeTimeline(inputBytes, valid)
    expect(output).toEqual(xml('0.5'))
    verifyTimeline(inputBytes, output, valid)
  },
)
