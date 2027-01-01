import { expect, it } from 'vitest'
import { readMakerCaptions } from '../../src/assets/makerCaptions'
import { readSerializedFile } from '../../src/assets/serialized'
import { memorySource } from '../../src/io/source'
import { makerMessages } from '../../src/web/i18n/maker'
import { makerSceneFile } from '../fixtures/makerScene'

it('resolves repeated slider captions in sibling order and preserves page-specific wording', async () => {
  const bytes = makerSceneFile()
  const labels = await readMakerCaptions(memorySource(bytes))
  const messages = makerMessages(labels)
  expect(messages.menu.faceAll).toBe('General face')
  expect(messages.menu.bodyAll).toBe('General body')
  expect(messages.shape('faceAll', 'f0').label).toBe('Whole face width')
  expect(messages.shape('faceShapes', 'f0').label).toBe('Face width')
  expect(messages.shape('faceAll', 'face.detailPower')).toEqual({
    label: 'Face detail',
    reset: 'Restore Face detail',
  })
  expect(messages.shape('bodyAll', 'body.detailPower')).toEqual({
    label: 'Body detail',
    reset: 'Restore Body detail',
  })
  expect(messages.shape('bodyAll', 'body.skinGlossPower')).toEqual({
    label: 'Skin gloss',
    reset: 'Restore Skin gloss',
  })
  expect(messages.skinLine).toBe('Show skin lines')
  expect(messages.skinDetails.face).toBe('Face detail type')
  expect(messages.skinDetails.body).toBe('Body detail type')
  expect(() => makerMessages(labels.filter((row) => row.text !== 'Body detail'))).toThrow('Missing')
  expect(messages.menu.ears).toBe('Ears')
  expect(messages.shape('ears', 'f47')).toEqual({ label: 'Ear size', reset: 'Reset' })
  expect(messages.shape('ears', 'f51').label).toBe('Lower ear shape')
  expect(messages.shape('eyes', 'face.hlDownY').label).toBe('Lower highlight Y')
  expect(messages.shape('bodyShapes', 'body.bustWeight').label).toBe('Bust weight')
  expect(messages.shape('bodyShapes', 'b11').label).toBe('Areola projection')
  expect(messages.shape('chin', 'f11').label).toBe('Chin tip height')
  expect(messages.shape('faceShapes', 'f11').label).toBe('Overview chin tip')
  expect(() => messages.shape('eyes', 'f11')).toThrow('Unbound')
  expect(messages.display.title).toBe('Preview controls')
  expect(messages.expression.noBlink).toBe('No blinking')
  expect(messages.overview.bodyShapes.presets.defaults).toBe('Default')
  expect(messages.foreground.eyes.choices).toEqual(['Use configuration', 'Off', 'On'])
  const ear = labels.find((row) => row.text === 'Ears')!
  const changed = labels.map((row) => (row === ear ? { ...row, text: '  Outer ear  ' } : row))
  expect(makerMessages(changed).menu.ears).toBe('  Outer ear  ')
  expect(() => makerMessages([...labels, ear])).toThrow('ambiguous')
  expect(() => makerMessages(labels.filter((row) => row.text !== 'Ear size'))).toThrow('Missing')
  expect(() =>
    makerMessages(labels.map((row) => (row === ear ? { ...row, text: '' } : row))),
  ).toThrow('Missing')
})

it('rejects wrong player layouts, external links, repeated transforms and wrong text owners', async () => {
  const bytes = makerSceneFile()
  const scene = await readSerializedFile(memorySource(bytes))
  const objects = [...scene.objects.values()]
  const parent = objects.find(
    (item) => item.classId === 224 && bytes.readUInt32LE(item.range.offset + 52) >= 2,
  )!.range.offset
  const caption = objects.find((item) => item.classId === 114)!.range.offset
  function corrupt(at: number, change: (copy: Buffer, at: number) => void) {
    const value = Buffer.from(bytes)
    change(value, at)
    return readMakerCaptions(memorySource(value))
  }
  await expect(corrupt(20, (v, i) => (v[i] = 0x36))).rejects.toThrow('Unsupported Maker')
  await expect(corrupt(scene.types[3]!.range.offset + 7, (v, i) => (v[i] = 0))).rejects.toThrow(
    'text type',
  )
  await expect(corrupt(parent + 56, (v, i) => v.writeUInt32LE(1, i))).rejects.toThrow('External')
  await expect(
    corrupt(parent + 60, (v, i) => v.writeBigInt64LE(v.readBigInt64LE(i), i + 12)),
  ).rejects.toThrow('Repeated')
  await expect(corrupt(caption + 4, (v, i) => v.writeBigInt64LE(1n, i))).rejects.toThrow(
    'text component',
  )
  await expect(corrupt(caption + 20, (v, i) => v.writeBigInt64LE(1n, i))).rejects.toThrow(
    'text component',
  )
  await expect(corrupt(caption + 196, (v, i) => v.writeUInt32LE(5000, i))).rejects.toThrow(
    'string layout',
  )
  await expect(corrupt(caption + 200, (v, i) => (v[i] = 0))).rejects.toThrow('Invalid Maker text')
  await expect(corrupt(caption + 200, (v, i) => (v[i] = 255))).rejects.toThrow()
})

it('stops cancelled or excessively large scene reads', async () => {
  const source = memorySource(makerSceneFile())
  await expect(readMakerCaptions(source, AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
  await expect(readMakerCaptions({ ...source, size: 16 * 1024 * 1024 + 1 })).rejects.toThrow(
    'Oversized',
  )
})
