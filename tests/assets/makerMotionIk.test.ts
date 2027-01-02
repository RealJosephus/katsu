import { expect, it } from 'vitest'
import { parseMakerMotionIk, selectMakerMotionIk } from '../../src/assets/makerMotionIk'
import { crc32 } from '../../src/io/crc32'

const utf8 = new TextEncoder()
const key = (name: string) => crc32(utf8.encode(name))

function table(fault = '', name = 'Hold') {
  const bytes: number[] = []
  function number(n: number, float = false) {
    const buffer = new DataView(new ArrayBuffer(4))
    if (float) buffer.setFloat32(0, n, true)
    else buffer.setInt32(0, n, true)
    bytes.push(...new Uint8Array(buffer.buffer))
  }
  function label(text: string) {
    const data = utf8.encode(text)
    if (data.length >= 128) bytes.push(128 + (data.length & 127))
    bytes.push(data.length >= 128 ? data.length >> 7 : data.length, ...data)
  }
  number(fault === 'count' ? 0x7fffffff : 2)
  for (const state of ['Walk', name]) {
    label(state)
    for (let i = 0; i < 4; i++) {
      number(fault === 'partner' ? 1 : 0)
      label(fault === 'empty' ? '' : state + 'End' + i)
      number(0.25, true)
      number(fault === 'weight' ? 1.01 : 0.75, true)
      label('Bend' + i)
      number(0.5, true)
    }
    number(2)
    for (const slot of [3, fault === 'slot' ? 8 : fault === 'duplicate' ? 3 : 0]) {
      number(slot)
      number(fault === 'editor' ? 2 : 0)
      number(fault === 'size' ? -1 : 2)
      for (const control of [43, fault === 'control' ? 44 : 2]) {
        number(control)
        for (let i = 0; i < 12; i++) number(fault === 'finite' ? Infinity : 10 * control + i, true)
      }
    }
  }
  return Uint8Array.from(bytes)
}

it('looks up pose data by controller name ID and preserves the two endpoints of each driver', () => {
  const name = 'X'.repeat(139)
  const bytes = table('', name)
  const input = new Uint8Array(bytes.length + 12)
  input.set(bytes, 5)
  const states = parseMakerMotionIk(input.subarray(5, -7))
  const state = selectMakerMotionIk(states, key(name), name)
  expect(state.name).toBe(name)
  expect(state.parts.map((p) => p.target)).toEqual([0, 1, 2, 3].map((i) => name + 'End' + i))
  expect(state.parts[1]).toEqual({
    target: name + 'End1',
    position: 0.25,
    rotation: 0.75,
    pole: 'Bend1',
    bend: 0.5,
  })
  expect([...state.corrections.keys()]).toEqual([3, 0])
  expect(state.corrections.get(3)).toEqual(
    [43, 2].map((control) => ({
      control,
      small: Float32Array.from({ length: 6 }, (_, i) => 10 * control + i),
      large: Float32Array.from({ length: 6 }, (_, i) => 10 * control + i + 6),
    })),
  )
  expect(selectMakerMotionIk(states, key('Walk'), 'Walk').name).toBe('Walk')
  expect(() => selectMakerMotionIk(states, 1, name)).toThrow('state')
  expect(() => selectMakerMotionIk(states, key('Walk'), name)).toThrow('state')
})

it('rejects ambiguous, unsupported or invalid records even outside the selected state', () => {
  for (const fault of [
    'count',
    'partner',
    'empty',
    'weight',
    'slot',
    'duplicate',
    'editor',
    'size',
    'control',
    'finite',
  ]) {
    expect(() => parseMakerMotionIk(table(fault)), fault).toThrow()
  }
  expect(() => parseMakerMotionIk(table('', 'Walk'))).toThrow('Duplicate')
  const bytes = table()
  for (const n of [0, 4, 5, 11, bytes.length - 1]) {
    expect(() => parseMakerMotionIk(bytes.slice(0, n))).toThrow()
  }
  expect(() => parseMakerMotionIk(Uint8Array.of(...bytes, 0))).toThrow('Trailing')
  for (const invalid of [
    [0xff, 0xff, 0xff, 0xff, 0x10],
    [0x84, 0],
    [4, 0xff],
    [4, 0],
  ]) {
    const broken = bytes.slice()
    broken.set(invalid, 4)
    expect(() => parseMakerMotionIk(broken)).toThrow()
  }
})
