import { expect, it } from 'vitest'
import { readShapeTable } from '../../src/assets/makerCurves'
import { shapeSampler } from '../../src/scene/shapeCurves'

const utf8 = (text: string) => new TextEncoder().encode(text)
const mask = (id: number, name = 'joint') => [id, name, 1, 0, 0, 1, 0, 0, 0, 0, 0].join('\t')
function track(name = 'joint') {
  const output = Buffer.alloc(4 + 1 + name.length + 4 + 25 * 40)
  output.writeUInt32LE(1)
  output.writeUInt8(name.length, 4)
  output.write(name, 5)
  let pos = output.writeUInt32LE(25, 5 + name.length)
  for (let i = 0; i <= 24; i++) {
    pos = output.writeUInt32LE(i, pos)
    for (const x of [i * i, 1, 2, (350 + i) % 360, 0, 0, 1, 1, 1]) pos = output.writeFloatLE(x, pos)
  }
  return output
}

it('reads packed Maker curves, wraps angles, indexes the head separately and preserves shared order', () => {
  const keys = track()
  const body = readShapeTable('body', keys, utf8(mask(22) + '\r\n' + mask(23)))
  const head = readShapeTable('head', keys, utf8(mask(51)))
  expect(head.bindings[0]!.control).toBe(95)
  const sample = shapeSampler(body)
  const data = new Float32Array(96).fill(0.5)
  data[22] = 0.125
  const first = sample(data).get('joint')!
  expect(Array.from(first)).toEqual([144, 0, 0, 2, 0, 0, 1, 1, 1])
  expect(sample(data).get('joint')).toBe(first)
  expect(sample(data, true).get('joint')![0]).toBe(9)
  data[23] = 9.5 / 24
  expect(sample(data).get('joint')![3]).toBeCloseTo(359.5)
  data[23] = 1.25
  const wide = sample(data).get('joint')!
  expect([wide[0], wide[3]]).toEqual([720, 380])
  expect(() => sample(new Float32Array(95))).toThrow()
  data[22] = NaN
  expect(() => sample(data)).toThrow()
})

it('preserves endpoint holds and extrapolated turns on their respective axes', () => {
  for (const [id, name, rotation] of [
    [4, 'cf_a_siri', 374],
    [27, 'cf_a_siri', 290],
    [24, 'cf_a_sk_05_01', 290],
    [24, 'cf_a_sk_03_01', 380],
  ] as const) {
    const sample = shapeSampler(readShapeTable('body', track(name), utf8(mask(id, name))))
    expect(sample(new Float32Array(96).fill(1.25)).get(name)![3]).toBe(rotation)
  }
})

it('rejects duplicate names, invalid positions, keys and masks before evaluation', () => {
  const data = track()
  const duplicate = Buffer.concat([data, data.subarray(4)])
  duplicate.writeUInt32LE(2)
  const nan = Buffer.from(data)
  nan.writeFloatLE(NaN, 18)
  const badIndex = Buffer.from(data)
  badIndex.writeUInt32LE(5, 14)
  for (const source of [
    duplicate,
    nan,
    badIndex,
    data.subarray(0, data.length - 1),
    Buffer.concat([data, Buffer.of(0)]),
  ])
    expect(() => readShapeTable('body', source, utf8(mask(0)))).toThrow()
  for (const text of [
    '',
    mask(44),
    mask(0, 'bone'),
    mask(0) + '\n' + mask(0),
    mask(0) + '\t0',
    mask(0).slice(0, -1) + '9',
  ])
    expect(() => readShapeTable('body', data, utf8(text))).toThrow()
})
