import { readFile } from 'node:fs/promises'
import { it, expect } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { readMakerNeck } from '../../src/assets/makerNeck'
import { memorySource } from '../../src/io/source'
import { neckFixture } from './neckFixture'

const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
it('binds a two-joint neck by controller ownership and prefab root', async () => {
  const rig = await readMakerNeck(memorySource(neckFixture()), decode)
  expect(rig.neck.id).toBe(9007199254741102n)
  expect(rig.aim.path).toEqual(['p_cf_body_bone', 'spine', 'neck', 'head', 'scale', 'aim'])
  expect(rig.base.path).toEqual(['p_cf_body_bone', 'spine', 'offset', 'base'])
  expect(rig.reference.path).toEqual(['p_cf_body_bone', 'spine', 'neck', 'reference'])
  expect(rig.states.map((s) => s.lookType)).toEqual([3, 1, 2, 0])
  expect(rig.states[2]).toEqual({
    lookType: 2,
    speed: 4,
    horizontalLimit: 60,
    verticalLimit: 55,
    margin: 3,
    away: 5,
    neck: { minimum: -15, maximum: 25, up: -20, down: 15 },
    head: { minimum: -10, maximum: 15, up: -10, down: 5 },
  })
  expect(rig.curve[0]).toEqual({ time: 0, value: 0, inTangent: 1, outTangent: 2 })
  expect(rig.duration).toBe(0.5)
})

it('rejects broken, mismatched and low-detail-only neck bindings', async () => {
  for (const fault of [
    'script',
    'owner',
    'cross',
    'ambiguous',
    'missing',
    'disabled',
    'curve',
    'limits',
    'state',
    'parameter',
    'head',
    'base',
  ] as const) {
    await expect(readMakerNeck(memorySource(neckFixture(fault)), decode), fault).rejects.toThrow(
      /controller|Maker/,
    )
  }
  await expect(
    readMakerNeck(memorySource(neckFixture()), decode, AbortSignal.abort()),
  ).rejects.toMatchObject({ name: 'AbortError' })
})
