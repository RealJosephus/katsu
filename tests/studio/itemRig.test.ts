import { expect, it } from 'vitest'
import { createRigReader } from '../../src/assets/rig'
import { readSerializedFile } from '../../src/assets/serialized'
import { memorySource, span } from '../../src/io/source'
import { createMotion } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import { studioMotion } from '../../src/timeline/studio'
import {
  studioItemBaseBranch,
  studioItemRig,
  studioItemFKBranch,
} from '../../src/timeline/studioItem'
import { readSceneAnimation } from '../../src/document/scene'
import { readItemControls } from '../../src/formats/studio/controls'
import { studioItemBoneCatalog, readStudioItemBones } from '../../src/formats/studio/itemBones'
import { readTimeline } from '../../src/timeline'
import { sampleStudioWithFolders } from '../fixtures/studio'
import { studioTables } from '../fixtures/studioTable'
import { studioHierarchy, studioRoot, mountStudioMotion } from '../../src/timeline/studioRig'
import { child, parent, rigFixture } from '../assets/rigFixture'

const source = memorySource(rigFixture().bytes)
const item = { group: 6, category: 3, number: 8, speed: 0.25 }
const index = new Map([[10, item]])
const definition = {
  ...item,
  source: 'studio/info/00.unity3d',
  table: 'ItemList_00_06_03',
  row: 1,
  pathId: 2n,
  range: span(source, 0, 20),
  label: 'Moving bell',
  manifest: 'props',
  bundle: 'bells.unity3d',
  asset: 'Joint \u2605',
  childRoot: 'Hook',
  animated: true,
  scalable: true,
}
const object = {
  key: 10,
  kind: 1,
  attachment: null,
  parent: null,
  position: [5, 4, 0],
  rotation: [0, 0, 0],
  scale: [2, 1, -1],
} as const
const nested = { ...object, key: 20, kind: 3, parent: 10, position: [0, 2, 1] } as const
const objects = [nested, { ...object, key: 30, kind: 3 }, object, { ...object, key: 40, kind: 3 }]
const constraint = {
  uniqueLoadId: '9',
  parentObjectIndex: '0',
  parentPath: 'Hook',
  childObjectIndex: '2',
  childPath: '',
  enabled: 'true',
  position: 'true',
  rotation: 'false',
  scale: 'false',
  positionOffsetX: '0',
  positionOffsetY: '0',
  positionOffsetZ: '0',
}

async function prefab() {
  const hierarchy = await createRigReader(source, await readSerializedFile(source)).hierarchy()
  const nodes = new Map(hierarchy.nodes)
  nodes.set(child, { ...nodes.get(child)!, name: 'Hook' })
  return {
    manifest: definition.manifest,
    bundle: definition.bundle,
    hierarchy: { ...hierarchy, nodes },
  }
}

it('uses the registered item bone, retaining disabled guide axes and the original dynamic request', async () => {
  const bytes = studioTables([
    { name: 'ItemBoneList_06_03', rows: [['Id'], ['invalid'], ['8', '', 'Hook']] },
  ])
  const file = memorySource(bytes)
  const lists = await readStudioItemBones(file, await readSerializedFile(file))
  expect(lists).toHaveLength(1)
  expect(lists[0]).toMatchObject({ group: 6, category: 3, number: 8, names: ['Hook'], row: 2 })
  const resolve = studioItemBoneCatalog([
    { path: 'studio/info/01.unity3d', lists },
    { path: 'studio/info/00.unity3d', lists: [{ ...lists[0]!, names: ['Old'] }] },
  ])
  const input = memorySource(sampleStudioWithFolders([], { ...item, bones: ['Old', 'Hook'] }))
  const scene = await readSceneAnimation(input)
  const controls = await readItemControls(input, scene.itemControlIndex.get(12)!)
  const rig = studioItemRig(definition, await prefab(), 3)
  const root = studioRoot({ ...object, key: 12 }, [], 3)
  const branch = studioItemFKBranch(root, rig, scene, controls, resolve)
  expect(branch.bindings).toEqual([
    { name: 'Hook', key: 502, mount: 'object/12/item/' + child, active: true },
  ])
  expect(branch.issues).toEqual([{ name: 'Old', reason: 'Unregistered item bone' }])
  expect(branch.dynamic).toBe(false)
  expect(controls.dynamic).toBe(true)
  expect(branch.mounts[0]!.rotation).toEqual([
    0,
    expect.closeTo(Math.SQRT1_2, 14),
    0,
    expect.closeTo(Math.SQRT1_2, 14),
  ])
  const inactive = studioItemFKBranch(root, rig, scene, { ...controls, enabled: false }, resolve)
  expect(inactive.mounts[0]!.rotation).toEqual([0, 0, 1, 0])
  expect(inactive.dynamic).toBe(true)
  expect(() => studioItemFKBranch(root, rig, scene, { ...controls, key: 22 }, resolve)).toThrow(
    'Stale',
  )
  const xml = new TextEncoder().encode(
    '<root>' +
      ['Pos', 'Rot']
        .map(
          (axis) =>
            '<interpolable owner="Timeline" id="guideObject' +
            axis +
            '" objectIndex="0" guideObjectPath="Hook"><keyframe time="0" valueX="1" valueY="0" valueZ="0" valueW="0"/></interpolable>',
        )
        .join('') +
      '</root>',
  )
  const bound = studioMotion(readTimeline(xml).tracks, {
    sceneId: 'prop',
    objects: [{ key: 12, kind: 1 }],
    rigs: new Map([[12, rig]]),
  })
  const p = mountStudioMotion(bound, 'prop', [root, ...branch.mounts])
  expect(p.unbound).toEqual([])
  expect(p.guideOnly.map((g) => g.axis)).toEqual(['position'])
  const frame = createMotion(p).sample(createPlayback().current)
  const node = p.channels.get(branch.mounts[0]!.id)!
  expect(frame.value(node.rotation)).toEqual([1, 0, 0, 0])
  expect(frame.value(node.position)).toEqual([1, 2, -1])
})

it('mounts saved children and constraint endpoints on the selected prefab before animation', async () => {
  const rig = studioItemRig(definition, await prefab(), 5)
  const rigs = new Map([[10, rig]])
  const tree = studioHierarchy(
    objects,
    () => [],
    rigs,
    (root, o) => {
      if (o.kind !== 1) return
      const branch = studioItemBaseBranch(root, rig, index)
      expect(branch).toMatchObject({ animated: true, speed: 0.25, issue: null })
      return branch
    },
  )
  expect(tree.unmounted).toEqual([])
  expect(tree.mounts.find((m) => m.id === 'object/20')!.parent).toBe('object/10/item/' + child)
  const constraints = [
    constraint,
    {
      ...constraint,
      uniqueLoadId: '12',
      parentObjectIndex: '1',
      parentPath: '',
      childObjectIndex: '3',
    },
  ]
  const bound = studioMotion([], { sceneId: 'bells', objects, rigs, constraints })
  const program = mountStudioMotion(bound, 'bells', tree.mounts)
  expect(program.constraintIssues).toEqual([])
  const frame = createMotion(program).sample(createPlayback().current)
  expect(frame.issues).toEqual([])
  expect(frame.value(program.channels.get('object/30')!.position)).toEqual([7, 6, 1])
  expect(frame.value(program.channels.get('object/40')!.position)).toEqual([7, 5, -1])
  const newer = studioMotion([], {
    sceneId: 'bells',
    objects,
    rigs: new Map([[10, { ...rig, generation: 6 }]]),
    constraints: [constraint],
  })
  expect(mountStudioMotion(newer, 'bells', tree.mounts).constraintIssues).toEqual([
    { index: 0, loadId: 9, reason: 'Unbound parent transform' },
  ])
})

it('solves animated scale guides through rotated parents and keeps disabled guide data separate', async () => {
  const file = await prefab()
  const source = { ...definition, childRoot: '' }
  const rig = studioItemRig(source, file, 3)
  const fixed = studioItemRig({ ...source, scalable: false, number: 9 }, file, 3)
  const rigs = new Map([
    [10, rig],
    [20, rig],
    [40, fixed],
  ])
  const items = new Map([
    [10, item],
    [20, item],
    [40, { ...item, number: 9 }],
  ])
  const objects = [
    { ...object, scale: [4, 2, -1] },
    { ...object, key: 20, parent: 10, rotation: [0, 0, 45], scale: [6, 3, 1] },
    { ...nested, key: 30, parent: 20, scale: [7, 8, 9] },
    { ...object, key: 40, parent: 10, scale: [2, 3, 4] },
  ] as const
  const tree = studioHierarchy(
    objects,
    () => ['scale'],
    rigs,
    (root, obj) => {
      if (obj.kind === 1) return studioItemBaseBranch(root, rigs.get(obj.key)!, items)
    },
  )
  expect(tree.unmounted).toEqual([])
  const xml =
    '<root>' +
    [1, 2, 3]
      .map(
        (i) =>
          '<interpolable owner="Timeline" id="guideObjectScale" guideObjectPath="" objectIndex="' +
          i +
          '">' +
          '<keyframe time="0" valueX="3" valueY="6" valueZ="2"/></interpolable>',
      )
      .join('') +
    '</root>'
  const sceneId = 'guide'
  const bound = studioMotion(readTimeline(new TextEncoder().encode(xml)).tracks, {
    objects,
    rigs,
    sceneId,
  })
  const p = mountStudioMotion(bound, sceneId, tree.mounts)
  expect(p.unbound).toEqual([])
  expect(p.world.reflectRotations).toBe(true)
  expect(p.guideOnly.map((g) => g.mount)).toEqual(['object/30', 'object/40'])
  const child = p.channels.get('object/20')!
  const folder = p.channels.get('object/30')!
  const locked = p.channels.get('object/40')!
  const tick = createPlayback().current
  const frame = createMotion(p).sample(tick)
  expect(frame.issues).toEqual([])
  expect(frame.writer(child.scaleGuide!.source)?.id).toBe('track/0')
  expect(frame.writer(child.scale)?.owner).toBe('GuideObject')
  expect(frame.value(child.scale)).toEqual([expect.closeTo(1, 12), expect.closeTo(2, 12), -2])
  expect(frame.value(folder.scale)).toEqual([
    expect.closeTo(1 / 3, 12),
    expect.closeTo(1 / 6, 12),
    0.5,
  ])
  expect(frame.value(locked.scale)).toEqual([0.25, 0.5, -1])
  for (const guide of p.guideOnly) expect(frame.value(guide.target)).toEqual([3, 6, 2])
  const muted = createMotion(p, { muted: ['track/0', 'track/1', 'track/2'] }).sample(tick)
  expect(muted.value(child.scaleGuide!.source)).toEqual([6, 3, 1])
  expect(muted.value(child.scale)).toEqual([expect.closeTo(2, 12), expect.closeTo(1, 12), -1])
  expect(p.guideOnly.map((g) => muted.value(g.target))).toEqual([
    [7, 8, 9],
    [2, 3, 4],
  ])
  const link = {
    id: 'pin',
    owner: 'NodesConstraints',
    source: 'object/10',
    target: child.id,
    priority: 0,
    enabled: true,
    rotationOffset: [0, 0, 0, 1],
  } as const
  const rotated = createMotion({ ...p, world: { ...p.world, links: [link] } }).sample(tick)
  expect(rotated.value(child.scale)).toEqual([0.75, 3, -2])
  const constrained = createMotion({
    ...p,
    world: { ...p.world, links: [{ ...link, scaleMode: 'projected', scaleOffset: [2, 3, 4] }] },
  }).sample(tick)
  expect(constrained.value(child.scale)).toEqual([2, 3, 4])
  expect(constrained.writer(child.scale)?.id).toBe('pin')
  expect(constrained.value(folder.scale)).toEqual([0.125, 1 / 6, -0.25])
})

it('distinguishes the guide pass from the final expression pass even for a hidden actor', async () => {
  const file = await prefab()
  const rig = studioItemRig({ ...definition, childRoot: '' }, file, 3)
  const rigs = new Map([
    [10, rig],
    [20, rig],
    [30, rig],
  ])
  const items = new Map([
    [10, item],
    [20, item],
    [30, item],
  ])
  const source = { ...object, scale: [3, 6, 2] } as const
  const parent = { ...object, key: 20, scale: [2, 3, 1] } as const
  const target = { ...object, key: 30, parent: 20 } as const
  const locked = { ...nested, key: 40, parent: 20 }
  const actor = { ...object, key: 50, kind: 0, visible: false }
  const scale = {
    ...constraint,
    parentPath: '',
    position: 'false',
    scale: 'true',
    scaleOffsetX: '0.5',
    scaleOffsetY: '2',
    scaleOffsetZ: '1',
  }
  const constraints = [
    scale,
    { ...scale, uniqueLoadId: '10', childObjectIndex: '3' },
    { ...constraint, uniqueLoadId: '11', childPath: 'Hook' },
    { ...constraint, uniqueLoadId: '12', parentPath: '', childPath: 'Hook' },
  ]
  function bind(withActor: boolean, pass?: 'expressions' | 'guides') {
    const objects = [source, parent, target, locked, ...(withActor ? [actor] : [])]
    const tree = studioHierarchy(
      objects,
      () => [],
      rigs,
      (root, o) => {
        if (o.kind === 1) return studioItemBaseBranch(root, rig, items)
      },
    )
    const bound = studioMotion([], { sceneId: 'stage', objects, rigs, constraints })
    const p = mountStudioMotion(bound, 'stage', tree.mounts, pass)
    expect(p.constraintIssues).toEqual([])
    const frame = createMotion(p).sample(createPlayback().current)
    expect(frame.issues).toEqual([])
    const driven = p.channels.get('object/30')!
    const fixed = p.channels.get('object/40')!
    const tip = p.channels.get('object/30/item/' + child)!
    expect(frame.writer(tip.position)?.id).toBe('nodesConstraints/12')
    return { p, frame, driven, fixed, tip }
  }
  for (const { p, frame, driven, fixed, tip } of [bind(false), bind(true, 'guides')]) {
    expect(p.constraintPass).toBe('guides')
    expect(p.suppressed).toEqual([
      { id: 'nodesConstraints/10', axis: 'scale', reason: 'disabled-axis' },
      { id: 'nodesConstraints/11', axis: 'position', reason: 'no-guide' },
    ])
    expect(frame.contributions(tip.position)).toHaveLength(1)
    expect(frame.value(driven.scaleGuide!.source)).toEqual([0.75, 4, 2])
    expect(frame.writer(driven.scaleGuide!.source)?.id).toBe('nodesConstraints/9')
    expect(frame.value(driven.scale)).toEqual([0.375, 4 / 3, 2])
    expect(frame.writer(driven.scale)?.owner).toBe('GuideObject')
    expect(frame.value(fixed.scale)).toEqual([0.5, 1 / 3, 1])
  }
  for (const { p, frame, driven, fixed, tip } of [bind(true), bind(false, 'expressions')]) {
    expect(p.constraintPass).toBe('expressions')
    expect(p.suppressed).toEqual([])
    expect(frame.contributions(tip.position)).toHaveLength(2)
    expect(frame.value(driven.scale)).toEqual([0.75, 4, 2])
    expect(frame.writer(driven.scale)?.id).toBe('nodesConstraints/9')
    expect(frame.value(fixed.scale)).toEqual([0.75, 4, 2])
  }
})

it('distinguishes a root attachment from an unresolved declaration or missing asset', async () => {
  const file = await prefab()
  const rig = studioItemRig({ ...definition, childRoot: '' }, file, 1)
  expect(rig.attachment).toBe(parent)
  expect(rig.issue).toBeNull()
  const absent = studioItemRig({ ...definition, childRoot: 'Absent' }, file, 1)
  expect(absent).toMatchObject({
    nativeAttachment: parent,
    attachment: null,
    issue: 'Missing child root Absent',
  })
  const tree = studioHierarchy(
    objects,
    () => [],
    new Map([[10, absent]]),
    (root, o) => (o.kind === 1 ? studioItemBaseBranch(root, absent, index) : undefined),
  )
  expect(tree.unmounted).toEqual([nested])
  expect(tree.unavailable).toEqual([{ key: nested.key, parent: object.key, attachment: null }])
  expect(() => studioItemRig({ ...definition, asset: 'Absent' }, file, 1)).toThrow('Missing')
  expect(() => studioItemRig(definition, { ...file, manifest: 'other' }, 1)).toThrow('bundle')
  const root = studioRoot(object, [], 1)
  expect(() => studioItemBaseBranch(root, rig, new Map([[10, { ...item, number: 9 }]]))).toThrow(
    'Stale',
  )
  expect(() => studioItemBaseBranch(studioRoot(object, [], 2), rig, index)).toThrow('Stale')
  expect(studioHierarchy(objects, () => []).unmounted).toEqual([nested])
})

it('preserves FindLoop order for the declared hook while rejecting ambiguous plugin paths', async () => {
  const file = await prefab()
  const { nodes } = file.hierarchy
  nodes.set(parent, { ...nodes.get(parent)!, children: [4n, child] })
  nodes.set(4n, { ...nodes.get(child)!, id: 4n, gameObjectId: 44n })
  const rig = studioItemRig(definition, file, 7)
  expect(rig.attachment).toBe(4n)
  expect(rig.issue).toContain('Multiple')
  expect(rig.itemPaths.get('Hook')).toBeNull()
  const branch = studioItemBaseBranch(studioRoot(object, [], 7), rig, index)
  expect(branch.mounts.map((m) => m.address)).toEqual([undefined, undefined])
  expect(branch.attachments.get(null)).toBe('object/10/item/4')
  const bound = studioMotion([], {
    sceneId: 'bells',
    objects,
    rigs: new Map([[10, rig]]),
    constraints: [constraint],
  })
  expect(bound.endpoints[0]!.parent).toMatchObject({ status: 'unbound', reason: 'ambiguous' })
  expect(studioItemRig({ ...definition, childRoot: definition.asset }, file, 7).attachment).toBe(
    parent,
  )
})
