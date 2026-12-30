import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { readMakerGaze } from '../../src/assets/makerGaze'
import { memorySource } from '../../src/io/source'
import { makerGazeRates } from '../../src/scene/makerGaze'
import { gazeFixture } from './gazeFixture'

const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
it('resolves both gaze transforms and the active bending interval from the base archive', async () => {
  const rig = await readMakerGaze(memorySource(gazeFixture()), decode)
  expect(rig.root).toEqual({ id: 9007199254740993n, object: 1n, name: 'Target 0' })
  expect(rig.center.name).toBe('Target 1')
  expect(rig.left.name).toBe('Target 2')
  expect(rig.right).toEqual({ id: -9007199254740995n, object: 4n, name: 'Target 3' })
  expect(rig.references[0]).toEqual({
    original: [0, 0, 0, 1],
    parent: [0, 0, Math.fround(0.6), Math.fround(0.8)],
  })
  expect(rig.references[1]).toEqual(rig.references[0])
  expect(rig).toMatchObject({
    forward: [0, 0, 1],
    up: [0, 1, 0],
    correct: true,
    spacing: 0.0625,
    away: 0.75,
  })
  expect(rig.states[3]).toMatchObject({
    threshold: 1,
    multiplier: 0.5,
    maxDifference: 15,
    speed: 11,
    frontDistance: 12,
    nearDistance: 1.5,
    horizontalLimit: 75,
    verticalLimit: 80,
  })
  expect(rig.states.map((state) => state.lookType)).toEqual([4, 3, 2, 1])
  expect(rig.states[3]!.limits).toEqual({ minimum: -24, maximum: 19, up: -20, down: 10 })
  expect(makerGazeRates(rig.states[0]!.limits, -4, 4, -15)).toEqual({
    left: 0,
    right: 0,
    vertical: 0.75,
  })
})

it('rejects mismatched gaze scripts, side order, references and invalid limits', async () => {
  for (const fault of [
    'script',
    'side',
    'duplicate',
    'owner',
    'orphan',
    'range',
    'states',
    'transform',
    'basis',
    'speed',
    'limit',
    'spacing',
    'center',
    'parent',
  ] as const)
    await expect(readMakerGaze(memorySource(gazeFixture(fault)), decode)).rejects.toThrow(
      /controller|Maker/,
    )
  await expect(
    readMakerGaze(memorySource(gazeFixture()), decode, AbortSignal.abort()),
  ).rejects.toMatchObject({ name: 'AbortError' })
})

it('mirrors the right range and retains precision up to the inverse interpolation boundary', () => {
  const limits = { minimum: -24, maximum: 16, up: 10, down: -20 }
  expect(makerGazeRates(limits, 0, 0, 5)).toEqual({
    left: Math.fround(2 * Math.fround(0.6) - 1),
    right: Math.fround(2 * Math.fround(0.4) - 1),
    vertical: -0.5,
  })
  expect(makerGazeRates(limits, 50, -48, -40)).toEqual({ left: 1, right: -1, vertical: 1 })
  expect(makerGazeRates(limits, -50, 48, 30)).toEqual({ left: -1, right: 1, vertical: -1 })
  const angle = Math.fround(0.13)
  expect(makerGazeRates(limits, angle, -angle, 0).left).toBe(2 * Math.fround((24 + angle) / 40) - 1)
  expect(() => makerGazeRates(limits, 0, NaN, 0)).toThrow()
  expect(() => makerGazeRates({ ...limits, up: 0 }, 0, 0, 0)).toThrow()
})
