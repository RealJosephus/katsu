import { expect, it } from 'vitest'
import { createMotion } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import type { Property } from '../../src/timeline/property'
import { readTimeline, rational } from '../../src/timeline'
import { studioMotion } from '../../src/timeline/studio'
import { studioConstraints } from '../../src/timeline/studioConstraints'
import type { WorldLink } from '../../src/timeline/world'

const quarter = [0, 0, Math.SQRT1_2, Math.SQRT1_2] as const
function hierarchy() {
  const base = new Map<string, Property>()
  function node(id: string, parent: string | null = null) {
    const position = id + '/pos',
      rotation = id + '/rot',
      scale = id + '/scale'
    base.set(position, [0, 0, 0])
    base.set(rotation, [0, 0, 0, 1])
    base.set(scale, [1, 1, 1])
    return { id, parent, position, rotation, scale }
  }
  const nodes = [node('receiver', 'anchor'), node('result'), node('anchor'), node('sender')]
  base.set('sender/pos', [10, 3, -2])
  base.set('sender/rot', quarter)
  base.set('sender/scale', [2, 3, 4])
  base.set('anchor/pos', [1, 1, 2])
  base.set('anchor/rot', quarter)
  base.set('anchor/scale', [2, 1, 4])
  return { base, nodes }
}
function link(source: string, target: string, priority = 0): WorldLink {
  return {
    source,
    target,
    priority,
    enabled: true,
    owner: 'constraint',
    id: source + '->' + target,
    positionOffset: [0, 0, 0],
  }
}
function close(value: Property | undefined, expected: number[]) {
  expect(value).toHaveLength(expected.length)
  expected.forEach((v, i) => expect((value as readonly number[])[i]).toBeCloseTo(v, 12))
}
it('maps TRS to a different parent and propagates the result before direct overrides', () => {
  const { base, nodes } = hierarchy()
  const links: WorldLink[] = [
    link('receiver', 'result'),
    {
      ...link('sender', 'receiver'),
      positionOffset: [1, 2, -1],
      rotationOffset: [0, 0, 1, 0],
      scaleOffset: [0.5, 2, 1],
    },
  ]
  const sample = createMotion({
    base,
    world: { nodes, links },
    tracks: [
      {
        id: 'direct',
        owner: 'editor',
        stage: 'override',
        priority: 0,
        group: 'body',
        target: 'receiver/pos',
        sample: () => [9, 9, 9],
      },
    ],
  }).sample(createPlayback().current)
  expect(sample.issues).toEqual([])
  close(sample.contributions('receiver/pos')[0]!.value, [2, -3, -2])
  close(sample.value('receiver/rot'), [0, 0, 1, 0])
  close(sample.value('receiver/scale'), [0.5, 6, 1])
  close(sample.value('result/pos'), [4, 5, -6])
  expect(sample.writer('receiver/pos')!.stage).toBe('override')
  expect(sample.writer('result/pos')!.id).toBe('receiver->result')
})

it('preserves hierarchy edges, reports the exact cycle and rejects invalid topology', () => {
  const { base, nodes } = hierarchy()
  const links = [
    link('receiver', 'anchor', 10),
    link('sender', 'receiver'),
    link('receiver', 'sender', -1),
    link('sender', 'result'),
  ]
  const sample = createMotion({ base, world: { nodes, links }, tracks: [] }).sample(
    createPlayback().current,
  )
  expect(sample.issues).toEqual([
    {
      id: 'receiver->anchor',
      target: 'anchor',
      reason: 'cycle',
      path: ['receiver', 'anchor', 'receiver'],
    },
    {
      id: 'receiver->sender',
      target: 'sender',
      reason: 'cycle',
      path: ['receiver', 'sender', 'receiver'],
    },
  ])
  close(sample.value('result/pos'), [10, 3, -2])
  const loop = nodes.map((n) => (n.id === 'anchor' ? { ...n, parent: 'receiver' } : n))
  expect(() => createMotion({ base, world: { nodes: loop, links }, tracks: [] })).toThrow(
    'Cyclic transform hierarchy',
  )
  expect(() =>
    createMotion({ base, world: { nodes: nodes.slice(0, 3), links }, tracks: [] }),
  ).toThrow('Missing world constraint endpoint')
})

it('inverts shear for positions and diagnoses only the indeterminate scales or singular channels', () => {
  const { base, nodes } = hierarchy()
  const graph = nodes.map((n) => (n.id === 'anchor' ? { ...n, parent: 'result' } : n))
  base.set('result/scale', [2, 1, 1])
  base.set('anchor/rot', [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)])
  const links: WorldLink[] = [
    { ...link('sender', 'receiver'), rotationOffset: [0, 0, 0, 1], scaleOffset: [1, 1, 1] },
  ]
  const run = () =>
    createMotion({ base, world: { nodes: graph, links }, tracks: [] }).sample(
      createPlayback().current,
    )
  const skewed = run()
  close(skewed.value('receiver/pos'), [3 * Math.SQRT1_2, -2 * Math.SQRT1_2, -1])
  expect(skewed.issues).toEqual([
    { id: 'sender->receiver', target: 'receiver/scale', reason: 'ambiguous-scale' },
  ])
  base.set('anchor/rot', quarter)
  base.set('anchor/scale', [0, 1, 1])
  const singular = run()
  expect(singular.issues.map((i) => i.reason)).toEqual(['singular-parent', 'singular-parent'])
  expect(singular.writer('receiver/pos')).toBeUndefined()
  close(singular.value('receiver/rot'), [0, 0, 0, 1])
})

it('projects both signed bases in a quaternion hierarchy and isolates vanishing divisors', () => {
  const { base, nodes } = hierarchy()
  const graph = nodes.map((n) => (n.id === 'anchor' ? { ...n, parent: 'result' } : n))
  base.set('result/scale', [-5, 1, 3])
  base.set('anchor/rot', [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)])
  base.set('receiver/rot', [0, 0, -Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)])
  const links: WorldLink[] = [
    { ...link('sender', 'receiver'), scaleOffset: [1, 2, 3], scaleMode: 'projected' },
  ]
  const sample = () =>
    createMotion({ base, world: { nodes: graph, links }, tracks: [] }).sample(
      createPlayback().current,
    )
  // Rotating the reflected basis by 45 degrees gives (-2,-2,3) before anchor scale.
  const forward = sample()
  expect(forward.issues).toEqual([])
  close(forward.value('receiver/scale'), [-0.5, -3, 1])
  links[0] = { ...link('anchor', 'sender'), scaleOffset: [1, 2, 3], scaleMode: 'projected' }
  close(sample().value('sender/scale'), [-4, -4, 36])
  links[0] = { ...link('sender', 'receiver'), scaleOffset: [1, 2, 3], scaleMode: 'projected' }
  base.set('result/scale', [-1, 1, 1])
  const failed = sample()
  expect(failed.issues).toEqual([
    { id: 'sender->receiver', target: 'receiver/scale', reason: 'singular-parent' },
  ])
  expect(failed.writer('receiver/scale')).toBeUndefined()
  expect(failed.writer('receiver/pos')?.id).toBe('sender->receiver')
})

it('accumulates reflection signs on each axis for Unity rotation reads, writes and guide scales', () => {
  const { base, nodes } = hierarchy()
  const s = Math.sin(Math.PI / 8),
    c = Math.cos(Math.PI / 8),
    h = Math.SQRT1_2
  const graph = nodes.map((n) => (n.id === 'result' ? { ...n, parent: 'receiver' } : n))
  base.set('anchor/rot', [0, 0, 0, 1])
  base.set('anchor/scale', [-4, 2, 1])
  base.set('receiver/rot', [0, 0, s, c])
  base.set('receiver/scale', [1, -2, 1])
  base.set('result/rot', [h, 0, 0, h])
  const world = { nodes: graph, reflectRotations: true }
  const read = (source: string, target: string): WorldLink => ({
    ...link(source, target),
    rotationOffset: [0, 0, 0, 1],
    scaleOffset: [1, 1, 1],
    scaleMode: 'projected',
  })
  const sample = (source: string, target: string) =>
    createMotion({
      base,
      tracks: [],
      world: { ...world, links: [read(source, target)] },
    }).sample(createPlayback().current)
  const reflected = sample('receiver', 'sender')
  expect(reflected.issues).toEqual([])
  close(reflected.value('sender/rot'), [0, 0, -s, c])
  close(reflected.value('sender/scale'), [-3, -6, 1])
  // The second reflection is on Y. Both signs survive even with positive determinant.
  const goal = [-c * h, s * h, -s * h, c * h] as const
  close(sample('result', 'sender').value('sender/rot'), [...goal])
  base.set('sender/rot', goal)
  close(sample('sender', 'result').value('result/rot'), [h, 0, 0, h])
  base.set('desired', [2, -6, 1])
  const guide = { id: 'scale', owner: 'guide', priority: 0, source: 'desired' }
  const guided = graph.map((n) => (n.id === 'receiver' ? { ...n, scaleGuide: guide } : n))
  const frame = createMotion({
    base,
    tracks: [],
    world: { ...world, nodes: guided, links: [] },
  }).sample(createPlayback().current)
  expect(frame.issues).toEqual([])
  close(frame.value('receiver/scale'), [-2 / 3, -2, 1])
})

it('validates a guide writer and diagnoses missing or singular scale inputs per channel', () => {
  const { base, nodes } = hierarchy()
  const guide = { id: 'scale', owner: 'guide', priority: 0, source: 'requested' }
  const graph = nodes.map((n) => (n.id === 'receiver' ? { ...n, scaleGuide: guide } : n))
  const program = { base, world: { nodes: graph, links: [link('sender', 'receiver')] }, tracks: [] }
  const sample = () => createMotion(program).sample(createPlayback().current)
  expect(sample().issues).toEqual([
    { id: 'scale', target: 'receiver/scale', reason: 'missing-input' },
  ])
  base.set('requested', [3, 2, 1])
  base.set('anchor/scale', [-1, 1, 1])
  base.set('receiver/rot', [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)])
  const frame = sample()
  expect(frame.issues).toEqual([
    { id: 'scale', target: 'receiver/scale', reason: 'singular-parent' },
  ])
  expect(frame.writer('receiver/scale')).toBeUndefined()
  expect(frame.writer('receiver/pos')?.id).toBe('sender->receiver')
  guide.source = 'anchor/scale'
  expect(sample).toThrow('Invalid transform channel')
  guide.id = 'sender->receiver'
  expect(sample).toThrow('duplicate writer')
})

it('uses native load IDs and animated flags with random access, mute and malformed neighbors', () => {
  const data = readTimeline(
    new TextEncoder().encode(
      '<root>' +
        '<interpolable owner="NodesConstraints" id="constraintEnabled" parameter="45">' +
        '<keyframe time="0" value="false"/><keyframe time="1" value="true"/></interpolable></root>',
    ),
  )
  const constraint = {
    uniqueLoadId: '45',
    enabled: 'false',
    parentObjectIndex: '1',
    childObjectIndex: '0',
    parentPath: '',
    childPath: '',
    position: 'true',
    positionOffsetX: '1',
    positionOffsetY: '2',
    positionOffsetZ: '-1',
    rotation: 'true',
    rotationOffsetX: '0',
    rotationOffsetY: '0',
    rotationOffsetZ: '1',
    rotationOffsetW: '0',
    scale: 'true',
    scaleOffsetX: '0.5',
    scaleOffsetY: '2',
    scaleOffsetZ: '1',
  }
  const input = {
    sceneId: 'stage',
    objects: [
      { key: 25, kind: 1 },
      { key: 10, kind: 1 },
    ],
    constraints: [
      { ...constraint, uniqueLoadId: '123', positionOffsetX: 'broken' },
      constraint,
      { ...constraint, uniqueLoadId: '8' },
      { ...constraint, uniqueLoadId: '8' },
      { ...constraint, uniqueLoadId: '9', parentObjectIndex: '3' },
    ],
  }
  const bound = studioMotion(data.tracks, input)
  const mapped = studioConstraints(bound, (t) => (t.objectKey === 25 ? 'sender' : 'receiver'))
  expect(mapped.issues.map((i) => i.index)).toEqual([0, 2, 3, 4])
  expect(mapped.links).toHaveLength(1)
  expect(mapped.links[0]!.scaleMode).toBe('projected')
  const { base, nodes } = hierarchy()
  const program = { tracks: bound.tracks, base, world: { nodes, links: mapped.links } }
  const motion = createMotion(program)
  const player = createPlayback()
  for (const n of [10n, 0n, 1n, 0n]) {
    const sample = motion.sample(player.seek(rational(n)))
    expect(sample.issues).toEqual([])
    close(sample.value('receiver/pos'), n ? [2, -3, -2] : [0, 0, 0])
    expect(sample.writer('receiver/pos')?.id).toBe(n ? 'nodesConstraints/45' : undefined)
  }
  const off = createMotion(program, { muted: ['track/0'] }).sample(player.seek(rational(1n)))
  expect(off.writer('receiver/rot')).toBeUndefined()
})
