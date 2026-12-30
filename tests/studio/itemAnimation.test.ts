import { expect, it } from 'vitest'
import { readAnimatorState } from '../../src/assets/animator'
import { readTransformClip } from '../../src/assets/animationClip'
import { readSerializedFile } from '../../src/assets/serialized'
import type { RigNode } from '../../src/assets/rig'
import { memorySource, span } from '../../src/io/source'
import { readSceneAnimation } from '../../src/document/scene'
import { readItemControls } from '../../src/formats/studio/controls'
import { animatorSampler, binary32 } from '../../src/timeline/animator'
import { studioItemFKBranch, studioItemRig } from '../../src/timeline/studioItem'
import { studioMotion } from '../../src/timeline/studio'
import { studioRoot, mountStudioMotion } from '../../src/timeline/studioRig'
import { readTimeline } from '../../src/timeline'
import { createPlayback } from '../../src/timeline/playback'
import { createMotion } from '../../src/timeline/motion'
import { rational as r } from '../../src/timeline/time'
import { animatorFile } from '../fixtures/animator'
import { sampleStudioWithFolders } from '../fixtures/studio'

async function animation() {
  const source = memorySource(animatorFile())
  const file = await readSerializedFile(source)
  const state = await readAnimatorState(source, file, 10n)
  return { source, state, clip: await readTransformClip(source, file, state) }
}

it('wraps saved phases using the original binary32 interval in either direction', async () => {
  const { state, clip } = await animation()
  expect(binary32(2 ** -149)).toEqual(r(1n, 1n << 149n))
  expect(binary32(Math.fround(-0.1))).toEqual(r(-13421773n, 134217728n))
  expect(() => binary32(NaN)).toThrow('finite')
  const sample = animatorSampler(state, clip, 3.25)
  const pose = sample(r(0n))
  expect(pose[0]).toEqual([0.25, 2.5, 4.75])
  expect(pose[1]).toEqual([
    0,
    expect.closeTo(Math.SQRT1_2, 14),
    0,
    expect.closeTo(Math.SQRT1_2, 14),
  ])
  expect(pose[2]).toEqual([1, 2, 3])
  expect(sample(r(2n ** 80n))).toEqual(pose)
  expect(sample(r(-1n, 2n))[0]).toEqual([0, 2, 4])
  expect(sample(r(-1n))[0]).toEqual([0.75, 3.5, 6.25])
  const hold = animatorSampler({ ...state, loop: false }, { ...clip, loop: false }, 0)
  expect(hold(r(42n))[0]).toEqual([1, 4, 7])
  expect(hold(r(-1n))[0]).toEqual([0, 2, 4])
  expect(() => animatorSampler(state, { ...clip, id: 1n }, 0)).toThrow('Stale')
})

it('rounds saved phase through clip seconds once and retains sub-frame project advances', async () => {
  const { state, clip } = await animation()
  const short = { ...clip, end: 0.75 }
  // The product with 3/4 is halfway between floats at 5376. Rounding to
  // even moves the phase from 2 to 3 units of 1/2048 beyond loop 7168.
  const saved = 7168 + 2 / 2048
  const sample = animatorSampler(state, short, saved)
  const at = (delta: bigint) => sample(r(delta, 65536n))[0]![0]
  expect(at(0n)).toBe(9 / 8192)
  expect(at(1n)).toBe(9 / 8192 + 1 / 131072)
  expect(at(-1n)).toBe(9 / 8192 - 1 / 131072)
  expect(at(0n)).toBe(9 / 8192)
  expect(() => animatorSampler(state, short, saved + 1 / 65536)).toThrow('finite binary32')
})

it('projects animated attachments into world constraints and falls back to saved speed on mute', async () => {
  const { state, clip, source } = await animation()
  const item = { group: 6, category: 3, number: 8, speed: 0.25 }
  const input = memorySource(sampleStudioWithFolders([], item))
  const scene = await readSceneAnimation(input)
  const controls = {
    ...(await readItemControls(input, scene.itemControlIndex.get(12)!)),
    normalizedTime: 0,
  }
  const definition = {
    ...item,
    source: 'info',
    table: 'props',
    row: 1,
    pathId: 1n,
    range: span(source, 0, 1),
    label: 'Lift',
    bundle: 'lift',
    manifest: '',
    asset: 'Lift',
    childRoot: 'Tip',
    animated: true,
    scalable: true,
  }
  const nodes = new Map<bigint, RigNode>()
  for (const [id, parent, name, children] of [
    [11n, null, 'Lift', [21n]],
    [21n, 11n, 'Arm', [22n]],
    [22n, 21n, 'Tip', []],
  ] as const) {
    nodes.set(id, {
      id,
      parent,
      name,
      children,
      gameObjectId: id - 1n,
      position: [0, 0, 0],
      rotation: [0, 0, 0, 1],
      scale: [1, 1, 1],
    })
  }
  const rig = studioItemRig(
    definition,
    { manifest: '', bundle: 'lift', hierarchy: { origin: source, nodes, roots: [11n] } },
    5,
  )
  const object = {
    key: 12,
    parent: null,
    position: [5, 4, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
  } as const
  const root = studioRoot(object, [], 5)
  const other = studioRoot({ ...object, key: 20 }, [])
  const branch = studioItemFKBranch(root, rig, scene, controls, () => undefined, { state, clip })
  expect(branch.animationBound).toBe(true)
  expect(branch.attachments.get(null)).toBe('object/12/item/22')
  const xml =
    '<root><interpolable owner="Timeline" id="objectAnimationSpeed" objectIndex="0"><keyframe time="0" value="0"/><keyframe time="1" value="2"/></interpolable></root>'
  const bound = studioMotion(readTimeline(new TextEncoder().encode(xml)).tracks, {
    sceneId: 'lift',
    objects: [
      { key: 12, kind: 1 },
      { key: 20, kind: 3 },
    ],
    rigs: new Map([[12, rig]]),
    constraints: [
      {
        uniqueLoadId: '5',
        parentObjectIndex: '0',
        parentPath: 'Arm/Tip',
        childObjectIndex: '1',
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
  const mounts = [root, ...branch.mounts, other]
  const p = mountStudioMotion(bound, 'lift', mounts)
  expect(p.constraintIssues).toEqual([])
  const t = createPlayback().seek(r(1n))
  const target = p.channels.get(other.id)!.position
  const result = createMotion(p).sample(t)
  expect(result.value(target)).toEqual([5.5, 7, 5.5])
  expect(result.writer(target)?.id).toBe('nodesConstraints/5')
  expect(
    createMotion(p, { muted: [bound.tracks[0]!.id] })
      .sample(t)
      .value(target),
  ).toEqual([5.125, 6.25, 4.375])
  const fk = mounts.map((m) => (m.id.endsWith('/22') ? { ...m, activeFK: true } : m))
  const fixed = createMotion(mountStudioMotion(bound, 'lift', fk)).sample(t)
  expect(fixed.value(p.channels.get('object/12/item/22')!.rotation)).toEqual([0, 0, 0, 1])
  expect(fixed.value(target)).toEqual([5.5, 7, 5.5])
  expect(() =>
    studioItemFKBranch(root, rig, scene, controls, () => undefined, {
      state: { ...state, transformId: 44n },
      clip,
    }),
  ).toThrow('Mismatched')
  expect(() =>
    studioItemFKBranch(root, rig, scene, controls, () => undefined, {
      state,
      clip: { ...clip, bindings: [{ ...clip.bindings[0]!, hash: 0, path: '' }] },
    }),
  ).toThrow('root animation')
})
