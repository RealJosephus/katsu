import { expect, test } from 'vitest'
import { assertOrigin } from '../../src/io/source'
import { dynamicsFixture } from './dynamicsFixture'

test('dynamic components retain owner order, independent transform links and profile limits', async () => {
  const { source, dynamics } = await dynamicsFixture()
  expect(dynamics.map((c) => [c.id, c.bust, c.side])).toEqual([
    [-100n, false, 'R'],
    [-101n, true, 'L'],
    [-102n, false, 'L'],
    [-103n, true, 'R'],
  ])
  for (const chain of dynamics) assertOrigin(chain.range, source)
  const right = dynamics[0]!
  expect(right.root).toBe(dynamics[2]!.root)
  expect(right.bones[0]).toBe('cf_d_siri01_R')
  expect(right).toMatchObject({ rate: 24, speed: 1.25, maxSteps: 3, force: [1, 2, 3], selected: 0 })
  const profile = right.patterns[2]!
  expect(profile).toMatchObject({
    name: 'Profile 2',
    gravity: [0, 2, -1],
    end: { offset: [2, 0, 0], damping: 0.25, elasticity: 0.5, stiffness: 0.75, inert: 0.125 },
  })
  expect(profile.parameters[1]).toEqual({
    reference: right.bones[1] + '_01',
    rotate: true,
    damping: 0.5,
    elasticity: 0.25,
    stiffness: 0.125,
    inert: 0.25,
    length: 2,
    radius: 0.25,
    limit: true,
    minimum: [-1, -2, -3],
    maximum: [1, 2, 3],
    minLength: -0.25,
    maxLength: 0.25,
    crush: true,
    minArea: -0.75,
    maxArea: 0.75,
    minExpansion: 0.125,
    maxExpansion: 0.625,
  })
})

test.each([
  ['root', /Unbound Maker dynamics transform/],
  ['cross', /Mismatched Maker particle reference/],
  ['owner', /owner or script/],
  ['duplicate', /Duplicate Maker particle chain/],
  ['number', /Non-finite float/],
  ['pattern', /dynamics layout/],
  ['length', /Incomplete Maker particle parameters/],
  ['flag', /Invalid flag/],
  ['namespace', /dynamics components/],
  ['assembly', /dynamics components/],
] as const)('rejects invalid dynamics data: %s', async (fault, reason) => {
  await expect(dynamicsFixture(fault)).rejects.toThrow(reason)
})
