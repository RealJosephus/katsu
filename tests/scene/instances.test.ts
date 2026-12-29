import { expect, test } from 'vitest'
import { createInstances } from '../../src/scene/instances'
import { readPmxScene } from '../../src/scene/pmx'
import { readVrmScene } from '../../src/scene/vrm'
import { fin } from '../formats/pmx/fin'
import { kite } from '../formats/vrm/kite'

const model = fin().bytes
const scene = readPmxScene(model)
const origin = { token: 'Fin', version: 'A', size: model.length }
const transform = () => Float32Array.of(1, 0, 0, 0, 0, 2, 0, 0, 0, 0, -1, 0, 0, 0, 3, 1)

test('copies placements and isolates same-source instances sharing node and renderer IDs', () => {
  const store = createInstances()
  const a = store.add('a', origin, scene)
  const b = store.add('b', origin, scene)
  const layout = store.layout([
    { instance: a, part: 0 },
    { instance: b, part: 0, sections: [1] },
  ])
  expect(layout.surfaceIds).toEqual([1, 2, 4])
  const first = layout.sample()
  expect(first.resolve(4)).toEqual({ instance: b, part: 0, section: 1 })
  expect(first.resolve(0)).toBeNull()
  expect(() => first.resolve(3)).toThrow('Unknown visible')
  const m = transform()
  store.place(a, m)
  m.fill(0)
  expect(() => first.resolve(4)).toThrow('Stale scene sample')
  const placed = layout.sample()
  expect(placed.frames[0]!.placement).toEqual(transform())
  expect(placed.frames[1]).toBe(first.frames[1])
  store.place(a, transform())
  expect(layout.sample().frames[0]).toBe(placed.frames[0])
  store.pose(a).weight(0, 0, 1.25)
  store.pose(a).rotate(1n, [0, 0, 20])
  expect(() => placed.resolve(4)).toThrow('Stale scene sample')
  expect(store.pose(b).getWeight(0, 0)).toBe(0)
  expect(store.pose(b).getRotation(1n)).toEqual([0, 0, 0])
  const posed = layout.sample()
  expect(posed.frames[0]!.revision).toBe(3)
  expect(posed.frames[0]!.delta?.[7]).toBe(0.3125)
  expect(posed.frames[1]).toBe(first.frames[1])
  store.place(a)
  store.pose(a).reset()
  const restored = layout.sample()
  expect(restored.frames[0]!.revision).toBe(4)
  expect(restored.frames[0]!.world).toBe(first.frames[0]!.world)
  expect(restored.frames[0]!.placement).toBeUndefined()
  expect(restored.frames[0]!.delta).toBeUndefined()
})

test('retains the document ID, retires old picks and rebinds a different source without leaking a pose', () => {
  const store = createInstances()
  const a = store.add('actor', origin, scene)
  const b = store.add('sibling', origin, scene)
  const previous = store.layout([{ instance: a, part: 0 }])
  store.pose(a).weight(0, 0, 1.25)
  const earlier = previous.sample()
  expect(() => store.replace(a, origin, { parts: [] })).toThrow('No instance parts')
  expect(earlier.resolve(1)?.instance).toBe(a)
  const bytes = kite(false).bytes()
  const other = readVrmScene(bytes)
  const next = store.replace(a, { token: 'Kite', version: 'B', size: bytes.length }, other)
  expect(next.id).toBe(a.id)
  expect(next.origin.version).toBe('B')
  expect(() => previous.sample()).toThrow('Stale geometry')
  expect(() => earlier.resolve(1)).toThrow('Stale geometry')
  expect(() => store.replace(a, origin, scene)).toThrow('Stale geometry')
  expect(() => store.remove(a)).toThrow('Stale geometry')
  const layout = store.layout([
    { instance: next, part: 1 },
    { instance: b, part: 0 },
    { instance: next, part: 0 },
  ])
  expect(layout.surfaceIds).toEqual([6, 3, 4, 5])
  const initial = layout.sample()
  expect(initial.resolve(6)).toEqual({ instance: next, part: 1, section: 0 })
  expect(store.pose(next).getWeight(0, 0)).not.toBe(1.25)
  store.pose(next).weight(0, 0, -0.5)
  const changed = layout.sample()
  expect(changed.frames[0]).not.toBe(initial.frames[0])
  expect(changed.frames[1]).toBe(initial.frames[1])
  expect(changed.frames[2]).not.toBe(initial.frames[2])
  store.remove(next)
  const again = store.add('actor', origin, scene)
  expect(store.layout([{ instance: again, part: 0 }]).surfaceIds).toEqual([7, 8])
  expect(() => changed.resolve(3)).toThrow('Stale geometry')
})

test('rejects invalid membership, ranges, impostor bindings and invalid placements atomically', () => {
  const store = createInstances()
  const a = store.add('a', origin, scene)
  const row = { instance: a, part: 0 }
  const before = store.layout([row]).sample()
  expect(() => store.add('a', origin, scene)).toThrow('Duplicate')
  expect(() => store.pose({ ...a })).toThrow('Stale geometry')
  expect(() => store.layout([])).toThrow('No visible')
  expect(() => store.layout([row, row])).toThrow('Duplicate')
  expect(() => store.layout([{ ...row, sections: [0, 0] }])).toThrow('Duplicate')
  expect(() => store.layout([{ ...row, part: -1 }])).toThrow('Unknown instance part')
  expect(() => store.layout([{ ...row, sections: [2] }])).toThrow('Unknown instance surface')
  expect(() => store.layout([{ ...row, sections: [] }])).toThrow('No visible surfaces')
  expect(() => store.place(a, new Float32Array(16))).toThrow('affine')
  expect(before.resolve(2)?.instance).toBe(a)
})
