import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { snapshot } from '../../src/io/patch'
import { sampleCard } from '../fixtures/kk'

function card(edition: 'KK' | 'KK SP' | 'KKS', changes: Record<string, unknown> = {}) {
  const status = encode(
    {
      version: '0.0.0',
      nested: { eyesBlink: true, eyesOpenMax: 0.625 },
      eyesOpenMax: 0.625,
      eyesBlink: true,
      mouthOpenMax: 0.125,
      eyesPtn: 0,
      ...changes,
    },
    { forceFloat32: true },
  )
  return snapshot(new Blob([sampleCard(edition, true, status), Uint8Array.of(71, 45, 19)]))
}

for (const edition of ['KK', 'KK SP'] as const) {
  it(
    'writes only the three fixed-width ' + edition + ' expression values and reopens them',
    async () => {
      const before = card(edition)
      const edits = [
        { field: 'status.eyesOpenMax', value: 0.682 },
        { field: 'status.eyesBlink', value: 0 },
        { field: 'status.mouthOpenMax', value: 0.247 },
      ]
      const expected = card(edition, { eyesOpenMax: 0.682, eyesBlink: false, mouthOpenMax: 0.247 })
      const { copy } = await prepareCopy(before, edits)
      expect(await copy.arrayBuffer()).toEqual(await expected.blob.arrayBuffer())
      const asset = await inspectFile(before, 'Model.png')
      await verifyCopy(asset, copy, edits)
      expect(await matchesMakerAssembly(before, expected)).toBe(false)
      expect(await matchesMakerAssembly(before, expected, undefined, true)).toBe(true)
      const changedPattern = card(edition, { eyesPtn: 1 })
      expect(await matchesMakerAssembly(before, changedPattern, undefined, true)).toBe(false)
      await expect(verifyCopy(asset, changedPattern.blob, [])).rejects.toThrow()
      for (const { field } of edits)
        for (const value of [-0.01, 1.01, NaN]) {
          await expect(prepareCopy(before, [{ field, value }])).rejects.toThrow()
        }
      await expect(
        prepareCopy(before, [{ field: 'status.eyesBlink', value: 0.1 }]),
      ).rejects.toThrow()
    },
  )
}

it('keeps unverified editions, version skew and partial control sets opaque', async () => {
  for (const source of [
    card('KKS'),
    card('KK', { version: '0.0.1' }),
    card('KK', { eyesBlink: 1 }),
    card('KK', { eyesOpenMax: 0 }),
    card('KK', { mouthOpenMax: -0.1 }),
  ]) {
    const asset = await inspectFile(source, 'Model.png')
    expect(asset.fields.filter((f) => f.id.startsWith('status.'))).toEqual([])
    expect(await matchesMakerAssembly(source, source, undefined, true)).toBe(false)
    await expect(prepareCopy(source, [{ field: 'status.eyesBlink', value: 1 }])).rejects.toThrow()
  }
})
