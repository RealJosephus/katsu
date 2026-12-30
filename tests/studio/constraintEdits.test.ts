import { expect, it } from 'vitest'
import { History } from '../../src/document/history'
import { rational, readTimeline } from '../../src/timeline'
import { createMotion } from '../../src/timeline/motion'
import { createPlayback } from '../../src/timeline/playback'
import { studioMotion } from '../../src/timeline/studio'
import {
  beginStudioConstraints,
  editStudioConstraint,
  updateStudioExpressions,
} from '../../src/timeline/studioConstraintEdits'
import { studioConstraintPass } from '../../src/timeline/studioConstraints'
import { mountStudioMotion, studioRoot } from '../../src/timeline/studioRig'

const link = {
  uniqueLoadId: '4',
  enabled: 'true',
  parentObjectIndex: '0',
  parentPath: '',
  childObjectIndex: '1',
  childPath: '',
  position: 'true',
  positionOffsetX: '0',
  positionOffsetY: '0',
  positionOffsetZ: '0',
  rotation: 'true',
  rotationOffsetX: '0',
  rotationOffsetY: '0',
  rotationOffsetZ: '0',
  rotationOffsetW: '1',
  scale: 'true',
  scaleOffsetX: '1',
  scaleOffsetY: '1',
  scaleOffsetZ: '1',
}
const id = 'nodesConstraints/4'
const tick = createPlayback().current
function scene(
  options: {
    nested?: boolean
    fixed?: boolean
    pass?: 'expressions' | 'guides'
    constraints?: (typeof link)[]
    gate?: boolean
  } = {},
) {
  const source = {
    key: 1,
    kind: 1,
    parent: null,
    position: [4, 0, 0],
    rotation: [0, 0, 0],
    scale: [6, 8, 2],
  } as const
  const child = {
    ...source,
    key: 2,
    kind: options.fixed ? 3 : 1,
    position: [1, 2, 3],
    scale: [3, 5, 7],
  } as const
  const anchor = { ...source, key: 3, position: [0, 0, 0], scale: [2, 2, 2] } as const
  const tracks = options.gate
    ? readTimeline(
        new TextEncoder().encode(
          '<root><interpolable owner="NodesConstraints" id="constraintEnabled" parameter="4">' +
            '<keyframe time="0" value="false"/><keyframe time="1" value="true"/></interpolable></root>',
        ),
      ).tracks
    : []
  const bound = studioMotion(tracks, {
    sceneId: 'scene',
    objects: [source, child, anchor],
    constraints: options.constraints ?? [link],
  })
  const parent = studioRoot(anchor, [])
  const receiver = studioRoot(child, [])
  const mounted = mountStudioMotion(
    bound,
    'scene',
    [
      studioRoot(source, []),
      parent,
      options.nested
        ? { ...receiver, parent: parent.id, worldScale: receiver.scale, scale: [1, 1, 1] }
        : receiver,
    ],
    options.pass,
  )
  expect(mounted.constraintIssues).toEqual([])
  return beginStudioConstraints(mounted, tick)
}
function sample(state: ReturnType<typeof scene>) {
  return createMotion(state).sample(tick)
}

it('restores the latest enabled pose but retains the creation scale through undo and redo', () => {
  const start = scene()
  const history = new History(start)
  const target = start.channels.get('object/2')!
  const first = sample(start)
  expect(first.value(target.position)).toEqual([4, 0, 0])
  expect(editStudioConstraint(start, id, 'enable', first)).toBe(start)
  const off = editStudioConstraint(start, id, 'disable', first)
  expect(off.restored?.local).toEqual({ position: [1, 2, 3], rotation: [0, 0, 0, 1] })
  expect(sample(off).value(target.scale)).toEqual([6, 8, 2])
  expect(editStudioConstraint(off, id, 'disable', sample(off))).toBe(off)
  const base = new Map(off.base)
  base.set(target.position, [10, 20, 30])
  base.set(target.rotation, [0, 0, 1, 0])
  base.set(target.scale, [9, 8, 7])
  const moved = { ...off, base }
  expect(() => editStudioConstraint(moved, id, 'enable', sample(off))).toThrow('Stale')
  const on = editStudioConstraint(moved, id, 'enable', sample(moved))
  history.commit(on)
  expect(sample(on).writer(target.rotation)?.id).toBe(id)
  const paused = editStudioConstraint(on, id, 'disable', sample(on))
  history.commit(paused)
  expect(sample(paused).value(target.position)).toEqual([10, 20, 30])
  expect(sample(paused).value(target.rotation)).toEqual([0, 0, 1, 0])
  expect(sample(paused).value(target.scale)).toEqual([6, 8, 2])
  history.commit(editStudioConstraint(paused, id, 'remove', sample(paused)))
  const removed = history.current
  expect(removed.world.links).toEqual([])
  expect(removed.originals.size).toBe(0)
  expect(sample(removed).value(target.scale)).toEqual([3, 5, 7])
  expect(() => editStudioConstraint(removed, id, 'enable', sample(removed))).toThrow('Unknown')
  history.undo()
  expect(sample(history.current).value(target.scale)).toEqual([6, 8, 2])
  history.undo()
  expect(sample(history.current).writer(target.position)?.id).toBe(id)
  history.redo()
  history.redo()
  expect(history.current).toBe(removed)
  expect(start.originals.get(id)?.position).toEqual([1, 2, 3])
  expect(() => editStudioConstraint(paused, id, 'enable', first)).toThrow('Stale')
  expect(() => editStudioConstraint(start, id, 'disable', sample(scene()))).toThrow('Stale')
})

it('preserves the scale request across a disable and restores the local creation scale on removal', () => {
  for (const pass of ['guides', 'expressions'] as const) {
    const start = scene({ nested: true, pass })
    const target = start.channels.get('object/2')!
    const request = target.scaleGuide!.source
    const frame = sample(start)
    expect(frame.value(target.scale)).toEqual(pass === 'guides' ? [1.5, 2, 0.5] : [3, 4, 1])
    const off = editStudioConstraint(start, id, 'disable', frame)
    expect(sample(off).value(request)).toEqual([3, 4, 1])
    expect(sample(off).value(target.scale)).toEqual([1.5, 2, 0.5])
    const removed = editStudioConstraint(off, id, 'remove', sample(off))
    expect(removed.restored?.local.scale).toEqual([1.5, 2.5, 3.5])
    expect(sample(removed).value(request)).toEqual([1.5, 2.5, 3.5])
    expect(sample(removed).value(target.scale)).toEqual([0.75, 1.25, 1.75])
  }
})

it('retains the detached scale and removes even a fully suppressed link', () => {
  const onlyScale = { ...link, position: 'false', rotation: 'false' }
  for (const pass of ['guides', 'expressions'] as const) {
    const start = scene({ nested: true, fixed: true, pass, constraints: [onlyScale] })
    const target = start.channels.get('object/2')!
    expect(start.world.links).toHaveLength(pass === 'guides' ? 0 : 1)
    const off = editStudioConstraint(start, id, 'disable', sample(start))
    expect(off.restored?.local).toEqual({})
    expect(off.constraintTargets.get(target.id)?.guideOnly?.scale).toEqual(
      pass === 'guides' ? [3, 5, 7] : [3, 4, 1],
    )
    expect(sample(off).value(target.scale)).toEqual([0.5, 0.5, 0.5])
    const removed = editStudioConstraint(off, id, 'remove', sample(off))
    expect(removed.restored?.local).toEqual({ scale: [0.5, 0.5, 0.5] })
    expect(removed.suppressed).toEqual([])
    expect(removed.constraintLinks).toEqual([])
    expect(start.constraintTargets.get(target.id)?.guideOnly?.scale).toEqual([3, 5, 7])
  }
})

it('keeps animated switches independent of edits and diagnoses orphaned tracks', () => {
  const start = scene({ gate: true, constraints: [{ ...link, enabled: 'false' }] })
  const target = start.channels.get('object/2')!
  const active = editStudioConstraint(start, id, 'enable', sample(start))
  const motion = createMotion(active)
  const later = createPlayback().seek(rational(1n))
  const driven = motion.sample(later)
  expect(driven.writer(target.scale)?.id).toBe(id)
  expect(motion.sample(tick).writer(target.scale)).toBeUndefined()
  expect(motion.sample(later).value(target.position)).toEqual([4, 0, 0])
  expect(
    createMotion(active, { muted: ['track/0'] })
      .sample(tick)
      .writer(target.scale)?.id,
  ).toBe(id)
  const removed = editStudioConstraint(active, id, 'remove', driven)
  expect(removed.unbound).toEqual([{ id: 'track/0', reason: 'Removed constraint ' + id }])
  expect(removed.tracks).toEqual([])
  expect(removed.restored?.local.scale).toEqual([3, 5, 7])
  expect(createMotion(removed).sample(later).writer(target.scale)).toBeUndefined()
  expect(start.tracks).toHaveLength(1)
})

it('does not capture the competing scale writer when disabling a lower priority link', () => {
  const start = scene({
    constraints: [link, { ...link, uniqueLoadId: '5', parentObjectIndex: '2' }],
  })
  const target = start.channels.get('object/2')!
  const first = sample(start)
  expect(first.writer(target.scale)?.id).toBe('nodesConstraints/5')
  const off = editStudioConstraint(start, id, 'disable', first)
  expect(off.base.get(target.scale)).toEqual([3, 5, 7])
  expect(sample(off).value(target.scale)).toEqual([2, 2, 2])
})

const active = { enabled: true, activeInHierarchy: true }

it('counts active registrations at Update and all callbacks at LateUpdate', () => {
  const registered = [
    active,
    { ...active, enabled: false },
    { ...active, activeInHierarchy: false },
    active,
  ]
  expect(studioConstraintPass({ registered: [], completed: 1 })).toBe('guides')
  expect(studioConstraintPass({ registered, completed: 0 })).toBe('guides')
  expect(studioConstraintPass({ registered, completed: 1 })).toBe('guides')
  expect(studioConstraintPass({ registered, completed: 2 })).toBe('expressions')
  expect(studioConstraintPass({ registered, completed: 3 })).toBe('expressions')
  for (const completed of [-1, 0.5, Infinity, NaN]) {
    expect(() => studioConstraintPass({ registered, completed })).toThrow('callback count')
  }
})

it('retains the last detached guide write across expression changes without resetting edit history', () => {
  const start = scene({ fixed: true, nested: true })
  const target = start.channels.get('object/2')!
  const full = { registered: [active], completed: 2 }
  const partial = { registered: [active, active], completed: 1 }
  const late = updateStudioExpressions(start, full, sample(start))
  const frame = sample(late)
  expect(late.suppressed).toEqual([])
  expect(late.originals).toBe(start.originals)
  expect(frame.writer(target.scale)?.id).toBe(id)
  expect(updateStudioExpressions(late, full, frame)).toBe(late)
  const early = updateStudioExpressions(late, partial, frame)
  expect(early.suppressed).toEqual([{ id, axis: 'scale', reason: 'disabled-axis' }])
  expect(early.constraintTargets.get(target.id)?.guideOnly?.scale).toEqual([3, 4, 1])
  expect(start.constraintTargets.get(target.id)?.guideOnly?.scale).toEqual([3, 5, 7])
  expect(sample(early).value(target.scale)).toEqual([0.5, 0.5, 0.5])
  expect(sample(early).writer(target.position)?.id).toBe(id)
  expect(() => updateStudioExpressions(early, full, frame)).toThrow('Stale')
  const paused = editStudioConstraint(early, id, 'disable', sample(early))
  const resumed = updateStudioExpressions(paused, full, sample(paused))
  expect(resumed.world.links[0]?.enabled).toBe(false)
  expect(sample(resumed).writer(target.scale)?.owner).toBe('GuideObject')
  const removed = editStudioConstraint(resumed, id, 'remove', sample(resumed))
  expect(removed.restored?.local.scale).toEqual([0.5, 0.5, 0.5])
  const without = updateStudioExpressions(removed, partial, sample(removed))
  expect(without.world.links).toHaveLength(0)
  expect(without.suppressed).toHaveLength(0)
})
