import { expect, it } from 'vitest'
import { memorySource } from '../src/io/source'
import { readMotion, sampleFov } from '../src/formats/vmd'
import { sampleMotion } from './fixtures/vmd'

it('accepts padding only after the terminated version signature', async () => {
  const bytes = sampleMotion()
  bytes[29] = 0xff
  await expect(readMotion(memorySource(bytes))).resolves.toHaveProperty('version', 'VMD 0002')
  bytes[25] = 0x31
  await expect(readMotion(memorySource(bytes))).rejects.toThrow('VMD 0002')
})

it('indexes each segment and samples the original and edited camera track', async () => {
  const { sections, fields, tail } = await readMotion(memorySource(sampleMotion()))
  expect(sections.map((s) => s.count)).toEqual([0, 0, 2, 1, 1, 0])
  expect(tail.length).toBe(0)
  expect(fields.map((k) => [k.frame, k.offset, k.value, k.projection])).toEqual([
    [0, 118, 30, 0],
    [30, 179, 50, 1],
  ])
  const edits = new Map<string, number>()
  expect(sampleFov(fields, 15, edits)).toBe(40)
  edits.set(fields[1]!.id, 42)
  expect(sampleFov(fields, 15, edits)).toBe(36)
  const reversed = [{ ...fields[1]!, curve: [0, 127, 0, 0] as const }, fields[0]!]
  expect(sampleFov(reversed, 15, edits)).toBeCloseTo(31.5)
  expect(sampleFov(reversed, 30, edits)).toBe(42)
  expect(sampleFov(reversed, -0.5, edits)).toBe(30)
  expect(sampleFov(reversed, 32, edits)).toBe(42)
  expect(() => sampleFov([...fields, fields[0]!], 0, edits)).toThrow('Ambiguous')
})

it('locates camera records after large bone tracks and keeps display keys and opaque tails', async () => {
  const sample = sampleMotion()
  const prefix = 1200 * 111 + 23
  const bytes = new Uint8Array(233 + prefix + 9 + 21 + 3)
  const view = new DataView(bytes.buffer)
  bytes.set(sample.subarray(0, 50))
  view.setUint32(50, 1200, true)
  view.setUint32(54 + 1200 * 111, 1, true)
  bytes.set(sample.subarray(58), 58 + prefix)
  view.setUint32(229 + prefix, 1, true)
  view.setUint32(238 + prefix, 1, true)
  const { fields, tail, sections } = await readMotion(memorySource(bytes))
  expect(fields[1]?.offset).toBe(179 + prefix)
  expect(sections.at(-1)).toMatchObject({ length: 30, count: 1 })
  expect(tail).toMatchObject({ offset: bytes.length - 3, length: 3 })
  view.setUint32(238 + prefix, 2, true)
  await expect(readMotion(memorySource(bytes))).rejects.toThrow('Truncated')
})

it('rejects truncation inside every declared block and accepts complete optional endings', async () => {
  const bytes = sampleMotion()
  for (let i = 0; i < bytes.length; i++) {
    const result = readMotion(memorySource(bytes.slice(0, i)))
    if ([58, 184, 216, 229].includes(i)) await expect(result).resolves.toHaveProperty('version')
    else await expect(result).rejects.toThrow('Truncated')
  }
  bytes.fill(255, 58, 62)
  await expect(readMotion(memorySource(bytes))).rejects.toThrow('byte 62')
  bytes[0] = 0
  await expect(readMotion(memorySource(bytes))).rejects.toThrow('VMD 0002')
})
