import { expect, test } from 'vitest'
import {
  collisions,
  compareTime,
  decimalTime,
  difference,
  frameAt,
  frameTime,
  loopTime,
  rational,
} from '../../src/timeline'

test('decimal seconds retain source precision beyond binary64', () => {
  expect(decimalTime('-.76E-5')).toEqual(rational(-19n, 2_500_000n))
  expect(decimalTime('7.e+1')).toEqual(rational(70n))
  expect(decimalTime('+007.00')).toEqual(rational(-14n, -2n))
  const earlier = decimalTime('9007199254740993')
  const later = decimalTime('9007199254740993.0000076')
  expect(compareTime(earlier, later)).toBe(-1)
  expect(difference(later, earlier)).toEqual(rational(19n, 2_500_000n))
  expect(frameAt(later, 1_000_000)).toBe(9007199254740993000008n)
})

test('absolute frame positions avoid cumulative drift at fractional rates', () => {
  const fps = rational(30_000n, 1_001n)
  const frame = frameAt(rational(3600n), fps)
  expect(frame).toBe(107892n)
  const stamp = frameTime(frame, fps)
  expect(frame * 33367n - frameAt(stamp, 1_000_000)).toBe(35964n)
  expect(frame * 1602n - frameAt(stamp, 48_000)).toBe(43157n)
  const origin = decimalTime('-2.0000076')
  expect(frameTime(0n, fps, origin)).toEqual(origin)
  expect(frameAt(frameTime(frame, fps, origin), fps, origin)).toBe(frame)
})

test('nearest frame ties go to the even cell on both sides of zero', () => {
  expect([-5n, -3n, -1n, 1n, 3n, 5n].map((n) => frameAt(rational(n, 60n), 30))).toEqual([
    -2n,
    -2n,
    0n,
    0n,
    2n,
    2n,
  ])
})

test('diagnostics count new overlaps, retaining coincident source records in source order', () => {
  const keys = ['1.0', '1.0000076', '10e-1', '1.000009'].map((source, id) => ({
    id: String(id),
    time: decimalTime(source),
  }))
  expect(collisions({ keys }, 48_000)).toEqual([
    { frame: 48000n, keyIds: ['0', '1', '2', '3'], extra: 2 },
  ])
  expect(collisions({ keys }, 1_000_000)).toEqual([])
  expect(collisions({ keys }, 48_000, decimalTime('1'))).toEqual([
    { frame: 0n, keyIds: ['0', '1', '2', '3'], extra: 2 },
  ])
})

test('loop seeks wrap exactly across fractional boundaries and negative times', () => {
  const start = rational(1n, 3n)
  const end = rational(5n, 6n)
  expect(loopTime(start, start, end)).toEqual(start)
  expect(loopTime(end, start, end)).toEqual(start)
  expect(loopTime(rational(-1n, 4n), start, end)).toEqual(rational(3n, 4n))
  expect(loopTime(decimalTime('5000000000.5'), start, end)).toEqual(rational(1n, 2n))
  expect(() => loopTime(start, end, start)).toThrow(/positive/)
  expect(() => loopTime(start, start, start)).toThrow(/positive/)
})

test('invalid input cannot trigger unbounded powers or silently change the rate', () => {
  for (const source of [
    '',
    '.',
    '1.2.3',
    ' 1',
    'NaN',
    'Infinity',
    '0x1',
    '1e1000',
    '1e-129',
    '1'.repeat(129),
  ]) {
    expect(() => decimalTime(source)).toThrow()
  }
  expect(() => rational(1n, 0n)).toThrow(/denominator/)
  for (const rate of [0, -1, 29.97, Infinity, NaN, rational(-1n)]) {
    expect(() => frameAt(rational(1n), rate)).toThrow()
    expect(() => frameTime(1n, rate)).toThrow()
    expect(() => collisions({ keys: [] }, rate)).toThrow()
  }
})
