import { expect, it } from 'vitest'
import { createRigReader } from '../../src/assets/rig'
import { readSerializedFile } from '../../src/assets/serialized'
import { memorySource, span } from '../../src/io/source'
import { createMotion } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import { studioMotion } from '../../src/timeline/studio'
import { studioItemBaseBranch, studioItemRig } from '../../src/timeline/studioItem'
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
