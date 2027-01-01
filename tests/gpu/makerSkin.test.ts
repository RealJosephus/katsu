import { expect, it } from 'vitest'
import { packSkinAttributes } from '../../src/gpu/makerSkinInput'

const uv2 = Float32Array.of(0, -0.5, 1, 1.5)
const uv3 = Float32Array.of(0.25, 0, 0.75, 1)

it('keeps all three skin coordinates independent of the packed color bits', () => {
  const uv4 = Float32Array.of(0, 0.125, 1, 0.875)
  const colors = Uint8Array.of(0, 255, 128, 0, 127, 0, 255, 255)
  const stream = packSkinAttributes({ uv2, uv3, uv4, colors }, 2)
  expect(stream.byteLength).toBe(56)
  const data = new Uint8Array(stream.buffer)
  expect([...stream.subarray(0, 6)]).toEqual([0, -0.5, 0.25, 0, 0, 0.125])
  expect(data.subarray(24, 28)).toEqual(colors.subarray(0, 4))
  expect([...stream.subarray(7, 13)]).toEqual([1, 1.5, 0.75, 1, 1, 0.875])
  expect(data.subarray(52)).toEqual(colors.subarray(4))
})

it('repeats the last authored UVs and supplies opaque white only for missing attributes', () => {
  const stream = packSkinAttributes({ uv2, uv3 }, 2)
  expect([...stream.subarray(4, 6)]).toEqual([0.25, 0])
  expect([...stream.subarray(11, 13)]).toEqual([0.75, 1])
  const data = new Uint8Array(stream.buffer)
  expect([...data.subarray(24, 28)]).toEqual([255, 255, 255, 255])
  expect([...data.subarray(52)]).toEqual([255, 255, 255, 255])
  expect(() => packSkinAttributes({ uv2, uv3, uv4: new Float32Array() }, 2)).toThrow('UV4')
  expect(() => packSkinAttributes({ uv2, uv3, colors: new Uint8Array(4) }, 2)).toThrow('colors')
  expect(() => packSkinAttributes({ uv2, uv3: uv3.with(1, NaN) }, 2)).toThrow('UV3')
  expect(() => packSkinAttributes({ uv2, uv3 }, 3)).toThrow('UV2')
})
