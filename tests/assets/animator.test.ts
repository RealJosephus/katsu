import { expect, it } from 'vitest'
import { readAnimatorState } from '../../src/assets/animator'
import { readTransformClip, streamedCurves } from '../../src/assets/animationClip'
import { readSerializedFile } from '../../src/assets/serialized'
import { memorySource } from '../../src/io/source'
import { animatorFile, animationId } from '../fixtures/animator'

async function read(options: Parameters<typeof animatorFile>[0] = {}) {
  const source = memorySource(animatorFile(options))
  const file = await readSerializedFile(source)
  const state = await readAnimatorState(source, file, 10n)
  return { source, file, state, clip: await readTransformClip(source, file, state) }
}

it('follows the state motion slot, avatar paths and all three runtime sections', async () => {
  const { source, file, state, clip } = await read()
  expect(state).toMatchObject({
    gameObjectId: 10n,
    transformId: 11n,
    animatorId: 12n,
    avatarId: 13n,
    controllerId: 14n,
    hash: 0xfcba35e7,
    enabled: true,
    speed: 0.5,
    loop: true,
    clipId: animationId,
    index: 1,
  })
  expect(state.paths).toEqual(
    new Map([
      [0, ''],
      [456, 'Arm/Tip'],
    ]),
  )
  expect(clip).toMatchObject({ id: animationId, name: 'Lift', start: 0, end: 1, loop: true })
  expect(clip.bindings).toEqual(
    ['position', 'rotation', 'scale'].map((channel, i) => ({
      channel,
      hash: 456,
      path: 'Arm/Tip',
      offset: [0, 3, 7][i],
    })),
  )
  expect(clip.stream).toEqual([0, 1, 2].map((i) => [{ time: 0, a: 0, b: 0, c: i + 1, d: 2 * i }]))
  expect(clip.dense).toEqual({
    start: 0,
    rate: 2,
    count: 4,
    frames: 3,
    values: new Float32Array([0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 0, -1]),
  })
  expect(clip.constant).toEqual(new Float32Array([1, 2, 3]))
  await expect(readTransformClip({ ...source, version: 'later' }, file, state)).rejects.toThrow(
    'version',
  )
  await expect(readAnimatorState(source, file, 10n, AbortSignal.abort())).rejects.toThrow()
})

it('rejects broken ownership, unsupported motion graphs and mismatched channels', async () => {
  await expect(read({ owner: 11n })).rejects.toThrow('owner')
  await expect(read({ motion: true })).rejects.toThrow('transform or update')
  await expect(read({ slot: 0 })).rejects.toThrow('local AnimationClip')
  await expect(read({ slot: 2 })).rejects.toThrow('clip index')
  await expect(read({ transitions: true })).rejects.toThrow('state graph')
  await expect(read({ path: 21 })).rejects.toThrow('Unknown Avatar path')
  await expect(read({ duplicate: true })).rejects.toThrow('Duplicate animation target')
  await expect(read({ frames: 2 })).rejects.toThrow('dense animation extent')
})

it('validates streamed frames, curve indices and the end marker before playback', () => {
  const end = 0x7f800000
  expect(streamedCurves(Uint32Array.of(end, 0), 0)).toEqual([])
  expect(() => streamedCurves(Uint32Array.of(0, 1, 0), 1)).toThrow('frame')
  expect(() => streamedCurves(Uint32Array.of(0, 1, 1, 0, 0, 0, 0, end, 0), 1)).toThrow('key')
  expect(() => streamedCurves(Uint32Array.of(0, 1, 0, 0, end, 0, 0, end, 0), 1)).toThrow('key')
  expect(() => streamedCurves(Uint32Array.of(0, 0, 0, 0, end, 0), 0)).toThrow('frame')
  expect(() => streamedCurves(Uint32Array.of(end, 0, 0), 0)).toThrow('terminator')
  expect(() => streamedCurves(Uint32Array.of(end, 0), 1)).toThrow('terminator')
  expect(() => streamedCurves(Uint32Array.of(0, 0), 0)).toThrow('terminator')
})
