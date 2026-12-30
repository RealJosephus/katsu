import { expect, it } from 'vitest'
import { readAnimatorState } from '../../src/assets/animator'
import { readTransformClip } from '../../src/assets/animationClip'
import { readSerializedFile } from '../../src/assets/serialized'
import type { RigNode } from '../../src/assets/rig'
import { memorySource, span } from '../../src/io/source'
import { readSceneAnimation } from '../../src/document/scene'
import { readItemControls } from '../../src/formats/studio/controls'
import { animatorSampler, binary32 } from '../../src/timeline/animator'
import { advanceStudioAnimator } from '../../src/timeline/studioAnimator'
import { studioScenePlayback, type StudioSceneTick } from '../../src/timeline/studioScenePlayback'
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
  expect(sample.normalized(saved)).toEqual(sample(r(0n)))
  expect(sample.normalized(0)[0]).toEqual([0, 2, 4])
  expect(sample.normalized(saved)[0]![0]).toBe(9 / 8192)
  expect(() => animatorSampler(state, short, saved + 1 / 65536)).toThrow('finite binary32')
})

async function liftAnimation(normalizedTime = 0) {
  const { state, clip, source } = await animation()
  const item = { group: 6, category: 3, number: 8, speed: 0.25 }
  const input = memorySource(sampleStudioWithFolders([], item))
  const scene = await readSceneAnimation(input)
  const controls = {
    ...(await readItemControls(input, scene.itemControlIndex.get(12)!)),
    normalizedTime,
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
  const { tracks } = readTimeline(new TextEncoder().encode(xml))
  const bound = studioMotion(tracks, {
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
  return { p, state, clip, root, rig, scene, controls, other, mounts, bound, tracks }
}

it('projects animated attachments into world constraints and falls back to saved speed on mute', async () => {
  const { p, state, clip, root, rig, scene, controls, other, mounts, bound } = await liftAnimation()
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

it('advances native animators once after the last speed command and holds the rate across pause', async () => {
  const { p, other, tracks, bound } = await liftAnimation()
  const commands: Record<number, StudioSceneTick['timeline']> = {
    21: 'play',
    22: 'pause',
    23: { seek: 0.5 },
    25: { seek: 0 },
  }
  const ticks = Array.from({ length: 26 }, (_, j) => {
    const timeline = commands[j]
    return { time: r(BigInt(j), 8n), unscaledSeconds: 0.125, ...(timeline && { timeline }) }
  })
  const source = { root: { duration: '2' }, tracks }
  const sequence = studioScenePlayback(source, ticks)
  const frames = [...sequence.replay(p)]
  const position = p.channels.get('object/12/item/22')!.position
  const target = p.channels.get(other.id)!.position
  function pose(step: number) {
    return [step / 64, 2 + step / 32, 4 + (3 * step) / 64]
  }
  expect(frames[0]!.update.value(position)).toEqual([0, 0, 0])
  expect(frames[0]!.frame.value(position)).toEqual(pose(1))
  expect(frames[21]!.frame.value(position)).toEqual(pose(22))
  expect(frames[22]!.frame.value(position)).toEqual(pose(23))
  expect(frames[23]!.update.value(position)).toEqual(pose(23))
  expect(frames[23]!.command.value(position)).toEqual(pose(23))
  expect(frames[23]!.frame.value(position)).toEqual(pose(27))
  expect(frames[23]!.frame.value(target)).toEqual([5 + 23 / 64, 6 + 23 / 32, 4 + 69 / 64])
  expect(frames[24]!.frame.value(position)).toEqual(pose(31))
  expect(frames[25]!.frame.value(position)).toEqual(pose(31))
  const muted = studioScenePlayback(source, ticks, { muted: [bound.tracks[0]!.id] })
  expect([...muted.replay(p)][25]!.frame.value(position)).toEqual(pose(26))
  expect([...sequence.replay(p)][25]!.frame.value(position)).toEqual(pose(31))
})

it('primes a saved nonzero animator for one second before restoring its pending phase', async () => {
  const { p, tracks } = await liftAnimation(3.25)
  const sequence = studioScenePlayback({ root: {}, tracks }, [
    { time: r(0n), unscaledSeconds: 0.125 },
    { time: r(1n, 8n), unscaledSeconds: 0.125 },
  ])
  const frames = [...sequence.replay(p)]
  const position = p.channels.get('object/12/item/22')!.position
  expect(frames[0]!.update.value(position)).toEqual([0.125, 2.25, 4.375])
  expect(frames[0]!.frame.value(position)).toEqual([0.25, 2.5, 4.75])
  expect(frames[1]!.update.value(position)).toEqual([0.25, 2.5, 4.75])
  expect(frames[1]!.frame.value(position)).toEqual([17 / 64, 2 + 17 / 32, 4 + 51 / 64])
})

it('rounds combined state rates before scaling the step and retains whole loops', () => {
  const state = { stateSpeed: 0.3, duration: 0.9 }
  expect(advanceStudioAnimator(state, 0, 1.7, 1 / 60)).toBe(0.009444446302950382)
  expect(advanceStudioAnimator(state, 2 ** 20, 1.7, 1 / 60)).toBe(2 ** 20)
  expect(advanceStudioAnimator(state, 0.5, 0, 1 / 60)).toBe(0.5)
  expect(() => advanceStudioAnimator({ ...state, duration: 0 }, 0, 1, 1)).toThrow('interval')
  expect(() => advanceStudioAnimator(state, 0, NaN, 1)).toThrow('phase')
})
