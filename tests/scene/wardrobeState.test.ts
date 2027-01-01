import { expect, it } from 'vitest'
import { accessoryStates, wardrobeStates } from '../../src/scene/wardrobeState'

const links = { notBot: false, notBra: false, notShorts: false }
const parts = (types: number[], paired: number[] = []) =>
  Array.from({ length: 9 }, (_, i) =>
    types[i] === undefined ? null : { stateType: types[i]!, pairedLayer: paired.includes(i) },
  )
const basic = [0, 1, 3]
const toggle = [0, 3]
const full = [0, 1, 2, 3]
const dressed = Array<number>(9).fill(0)

it('computes different paired layer rules for clothing and underwear', () => {
  const all = [0, 1, 2, 3]
  const available = (types: number[]) =>
    wardrobeStates(parts(types, all), links).available.slice(0, 4)
  expect(available([1, 2, 1, 2])).toEqual([toggle, toggle, toggle, full])
  expect(available([2, 1, 2, 1])).toEqual([toggle, toggle, full, toggle])
  expect(available([0, 2, 0, 2])).toEqual([basic, basic, basic, full])
  expect(available([0, 3, 1])).toEqual([basic, basic, toggle, toggle])
  expect(available([255, 1, 255, 1])).toEqual([[], toggle, [], toggle])
  const noBra = wardrobeStates(parts([3, 3, 2, 0], [3]), { ...links, notBra: true })
  expect(noBra.available.slice(2, 4)).toEqual([basic, basic])
  const neither = wardrobeStates(parts([3, 3, 2, 0], [2, 3]), {
    ...links,
    notBra: true,
    notShorts: true,
  })
  expect(neither.available.slice(2, 4)).toEqual([[], []])
})

it('walks in the requested direction and stops at an unsupported original state', () => {
  const { change } = wardrobeStates(parts([1, 0, 2]), links)
  const seed = [2, 2, 2, 2, 2, 2, 2, 2, 2]
  expect(change(seed, { kind: 'set', slot: 0, state: 1 })[0]).toBe(2)
  expect(change(seed, { kind: 'set', slot: 0, state: 1, forward: false })[0]).toBe(0)
  expect(change(seed, { kind: 'next', slot: 1 })[1]).toBe(3)
  expect(change(seed, { kind: 'previous', slot: 1 })[1]).toBe(1)
  expect(change(dressed, { kind: 'previous', slot: 2 })[2]).toBe(3)
  expect(change(dressed, { kind: 'set', slot: 4, state: 2 })[4]).toBe(2)
  expect(change(seed, { kind: 'refresh' })).toEqual([3, 3, 2, 2, 2, 2, 2, 2, 2])
  expect(seed).toEqual(Array(9).fill(2))
})

it('propagates undressing and restoration without overwriting a worn partner', () => {
  const { change } = wardrobeStates(parts([0, 1, 2, 3]), {
    ...links,
    notBot: true,
    notShorts: true,
  })
  const partial = change(dressed, { kind: 'next', slot: 0 })
  expect(partial.slice(0, 2)).toEqual([1, 0])
  const off = change(partial, { kind: 'next', slot: 1 })
  expect(off.slice(0, 2)).toEqual([3, 3])
  expect(change(off, { kind: 'previous', slot: 0 }).slice(0, 2)).toEqual([1, 1])
  const all = change(dressed, { kind: 'all', state: 3 })
  expect(change(all, { kind: 'set', slot: 3, state: 2 }).slice(2, 4)).toEqual([2, 2])
  expect(change([3, 1, 3, 2, 0, 0, 0, 0, 0], { kind: 'refresh' }).slice(0, 4)).toEqual([3, 3, 3, 3])
  expect(change(dressed, { kind: 'all', state: 1 }).slice(0, 4)).toEqual([3, 3, 1, 1])
})

it('synchronizes both shoe slots in order and preserves an absent shoe on restore', () => {
  const model = wardrobeStates(parts([3, 3, 3, 3, 0, 1, 2, 1]), links)
  expect(model.hasShoes(0)).toBe(true)
  expect(model.hasShoes(1)).toBe(false)
  const off = model.change(dressed, { kind: 'next', slot: 7 })
  expect(off.slice(7)).toEqual([3, 3])
  expect(model.change(off, { kind: 'next', slot: 7 }).slice(7)).toEqual([0, 3])
  expect(model.change(off, { kind: 'set', slot: 8, state: 1 }).slice(7)).toEqual([1, 1])
  expect(model.change(dressed, { kind: 'all', state: 2 }).slice(4)).toEqual([3, 3, 2, 2, 2])
})

it('rejects invalid state types, command inputs and status lengths', () => {
  expect(() => wardrobeStates([], links)).toThrow('nine')
  for (const type of [-1, 256, 1.5])
    expect(() => wardrobeStates(parts([type]), links)).toThrow('state type')
  const { change } = wardrobeStates(parts([]), links)
  expect(() => change([], { kind: 'all', state: 2 })).toThrow('states')
  expect(() => change(dressed, { kind: 'set', slot: 9, state: 0 })).toThrow('slot')
  expect(() => change(dressed, { kind: 'set', slot: 0, state: 4 })).toThrow('state')
})

it('counts empty accessory slots and keeps unmapped flags for category changes', () => {
  const { change, count } = accessoryStates([0, 0, 1, 2].map((hideCategory) => ({ hideCategory })))
  const seed = [true, true, true, true, true]
  expect([count(0), count(1), count(2)]).toEqual([2, 1, -1])
  expect(change(seed, { kind: 'category', category: 0 }, false)).toEqual([
    false,
    false,
    true,
    true,
    true,
  ])
  expect(change(seed, { kind: 'category', category: 2 }, false)).toEqual(seed)
  expect(change(seed, { kind: 'slot', slot: 4 }, false)).toEqual([true, true, true, true, false])
  expect(change(seed, { kind: 'slot', slot: 5 }, false)).toEqual(seed)
  expect(change(seed, { kind: 'all' }, false)).toEqual(Array(5).fill(false))
  expect(seed).toEqual(Array(5).fill(true))
  expect(() => change([], { kind: 'all' }, true)).toThrow('flags')
})
