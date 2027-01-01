import { expect, it } from 'vitest'
import { readMakerAmbient } from '../../src/assets/makerScene'
import { readSerializedFile } from '../../src/assets/serialized'
import { memorySource } from '../../src/io/source'
import { makerSceneFile } from '../fixtures/makerScene'

function flat() {
  const data = Buffer.alloc(332)
  data.writeFloatLE(0.25, 36)
  data.writeFloatLE(0.5, 40)
  data.writeFloatLE(1, 44)
  data.writeFloatLE(1.75, 84)
  data.writeInt32LE(3, 88)
  data.writeFloatLE(NaN, 248)
  return data
}

it('reads flat sky channels without applying skybox intensity or decoding unused probes', async () => {
  const source = memorySource(makerSceneFile([flat()]))
  const reads: number[] = []
  const sky = await readMakerAmbient({
    ...source,
    read(offset, length, signal) {
      reads.push(length)
      return source.read(offset, length, signal)
    },
  })
  expect(sky).toEqual([0.25, 0.5, 1])
  expect(reads.at(-1)).toBe(332)
  expect(Math.max(...reads)).toBeLessThan(source.size)
  await expect(readMakerAmbient(source, AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
})

it('rejects ambiguous settings, unknown layouts, other lighting modes and corrupt sky colors', async () => {
  const read = (...records: Buffer[]) => readMakerAmbient(memorySource(makerSceneFile(records)))
  await expect(read()).rejects.toThrow('render settings')
  await expect(read(flat(), flat())).rejects.toThrow('render settings')
  await expect(read(flat().subarray(0, 328))).rejects.toThrow('render settings')
  const scene = makerSceneFile([flat()])
  const file = await readSerializedFile(memorySource(scene))
  const type = file.types.find((t) => t.classId === 104)!
  scene[type.range.offset + 7] = 1
  await expect(readMakerAmbient(memorySource(scene))).rejects.toThrow('render settings')
  const other = flat()
  other.writeInt32LE(1, 88)
  await expect(read(other)).rejects.toThrow('flat')
  for (const value of [-1, NaN, Infinity]) {
    const data = flat()
    data.writeFloatLE(value, 44)
    await expect(read(data)).rejects.toThrow('ambient color')
  }
})
