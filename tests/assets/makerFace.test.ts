import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { faceTransfers, readMakerFace } from '../../src/assets/makerFace'
import { memorySource } from '../../src/io/source'
import { faceFixture } from './faceFixture'
import { sceneFixture } from './sceneFixture'

const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
it('resolves face patterns through their local owners and complete 64-bit renderer IDs', async () => {
  const face = await readMakerFace(memorySource(faceFixture()), decode)
  expect(face.blink).toEqual({ frequency: 24, speed: 0.125 })
  expect(face.correction).toEqual({ up: 0, down: 0.25, side: 0.125 })
  expect(
    face.targets.map((t) => [t.objectId, t.rendererId, t.meshId, t.bindings[0]!.control]),
  ).toEqual([
    [1n, 9007199254740994n, 43n, 'brows'],
    [2n, 9007199254740995n, 44n, 'eyes'],
    [3n, 9007199254740996n, 43n, 'mouth'],
  ])
  expect(face.targets[0]!.bindings[0]!.patterns).toEqual([
    { close: 0, open: 1 },
    { close: 1, open: 1 },
  ])
  const moved = structuredClone(face, { transfer: faceTransfers(face) })
  expect(face.targets[0]!.positions.length).toBe(0)
  expect(moved.targets[0]!.positions.length).toBe(15)
  expect(moved.targets[1]!.shapes.channels).toHaveLength(2)
})
it('requires a valid controller, target graph and all pattern indices', async () => {
  for (const [fault, message] of [
    ['script', /controller/],
    ['hash', /Hash128/],
    ['owner', /renderer/],
    ['channel', /channel/],
    ['overlap', /overlapping/],
    ['pointer', /reference/],
    ['frequency', /blink/],
    ['disabled', /controller/],
  ] as const)
    await expect(readMakerFace(memorySource(faceFixture(fault)), decode)).rejects.toThrow(message)
  await expect(readMakerFace(memorySource(sceneFixture().bundle), decode)).rejects.toThrow(
    /controller/,
  )
  const signal = AbortSignal.abort()
  await expect(readMakerFace(memorySource(faceFixture()), decode, signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
})
