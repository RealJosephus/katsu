import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { makerDefaults } from '../../src/document/maker'
import { readMakerPreset } from '../../src/document/makerPreset'
import { memorySource } from '../../src/io/source'
import { characterList } from '../assets/patternFixture'
import { sampleCard } from '../fixtures/kk'

it('binds the embedded Maker defaults to a separate, verified card', async () => {
  const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
  const card = sampleCard('KK', true, undefined, { shapeValueFace: Array(52).fill(0.125) })
  const bundle = memorySource(characterList('ill_Default_Female', card))
  const preset = await readMakerPreset(bundle, 1, decode)
  const defaults = makerDefaults(preset)
  expect(defaults.sex).toBe(1)
  expect(defaults.reset('f6')).toBe(0.125)
  expect(defaults.reset('body.bustWeight')).toBe(0.625)
  expect(new Uint8Array(await preset.source.blob.arrayBuffer())).toEqual(card)
  expect(preset.source.token).not.toBe(bundle.token)
  await expect(readMakerPreset(bundle, 0, decode)).rejects.toThrow('Missing Maker script')
  await expect(
    readMakerPreset(memorySource(characterList('ill_Default_Male', card)), 0, decode),
  ).rejects.toThrow('Mismatched Maker preset')
  await expect(
    readMakerPreset(
      memorySource(characterList('ill_Default_Female', sampleCard('KKS'))),
      1,
      decode,
    ),
  ).rejects.toThrow()
  await expect(readMakerPreset(bundle, 1, decode, AbortSignal.abort())).rejects.toThrow()
})
