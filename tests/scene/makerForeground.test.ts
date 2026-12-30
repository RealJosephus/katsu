import { expect, it } from 'vitest'
import type { EyePattern } from '../../src/formats/kk/eyePatterns'
import { foregroundQueue, makerForeground } from '../../src/scene/makerForeground'

const base: EyePattern = { id: 0, morph: 0, showBase: true, showIris: true }
function effect(id: number, slot: number): EyePattern {
  return {
    ...base,
    id,
    special: {
      slot,
      texture: { name: 'mark' + id, archive: 'eyes' },
      tiles: [1, 1, 1],
      sizeWidth: 0,
      sizeSpeed: 0,
      angleSpeed: 0,
      sway: 0,
    },
  }
}

it('resolves independent card overrides and the host fallback before sorting each layer', () => {
  const layers = ['brow', 'sclera', 'iris', 'eyeline', 'frontHair'] as const
  for (const eyes of [false, true])
    for (const brows of [false, true])
      for (const e of [0, 1, 2])
        for (const b of [0, 1, 2]) {
          const state = makerForeground(undefined, base, e, b, { eyes, brows })
          const normal = e === 1 || (e === 0 && !eyes)
          expect(layers.map((layer) => foregroundQueue(layer, state))).toEqual([
            b === 1 || (b === 0 && !brows) ? 2900 : 2800,
            ...(normal ? [2901, 2902, 2903] : [2801, 2802, 2803]),
            2850,
          ])
        }
  expect(makerForeground(undefined, base, 0, 0, null)).toMatchObject({ eyes: true, brows: true })
  expect(() => makerForeground(undefined, base, -1, 1, null)).toThrow()
  expect(() => makerForeground(undefined, base, 1, 3, null)).toThrow()
  expect(() => makerForeground(undefined, effect(1, 3), 1, 2, null)).toThrow()
})

it('preserves active switch history across hidden slots, replacement and reactivation', () => {
  let state = makerForeground(undefined, base, 2, 2, null)
  const a = effect(21, 0)
  const b = effect(22, 0)
  const c = effect(23, 1)
  const d = effect(27, 2)
  function check(pattern: EyePattern, eyes: number, brows: number, queue: number) {
    state = makerForeground(state, pattern, eyes, brows, null)
    expect(foregroundQueue('special', state)).toBe(queue)
    expect(makerForeground(state, pattern, eyes, brows, null)).toBe(state)
  }
  check(a, 2, 2, 2802)
  const first = state
  check(b, 2, 2, 2902)
  check(b, 2, 1, 2902)
  check(b, 1, 1, 2902)
  check(b, 2, 1, 2802)
  check(b, 2, 2, 2802)
  check(base, 1, 2, 2902)
  check(c, 2, 2, 2802)
  check(d, 2, 2, 2802)
  check(a, 2, 2, 2902)
  check(d, 1, 2, 2902)
  check(base, 2, 2, 2902)
  check(a, 2, 2, 2902)
  check(d, 2, 2, 2802)
  check(base, 1, 2, 2902)
  check(a, 2, 2, 2802)
  expect(first).toMatchObject({ special: true, switches: 1 })
})
