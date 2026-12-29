import { crc32 as reference } from 'node:zlib'
import { expect, it } from 'vitest'
import { crc32 } from '../../src/io/crc32'

it('matches IEEE CRC-32 for PNG headers and across ZIP payload windows', () => {
  expect(crc32(new Uint8Array())).toBe(0)
  expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926)
  expect(crc32(new TextEncoder().encode('IEND'))).toBe(0xae426082)
  const bytes = Uint8Array.from({ length: 131151 }, (_, index) => index)
  const expected = reference(bytes)
  expect(crc32(bytes)).toBe(expected)
  let next = 0
  for (let offset = 0; offset < bytes.length; offset += 65536)
    next = crc32(bytes.subarray(offset, offset + 65536), next)
  expect(next).toBe(expected)
})
