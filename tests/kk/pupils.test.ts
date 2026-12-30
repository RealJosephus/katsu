import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { makerFields } from '../../src/document/maker'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { pupilKeys } from '../../src/formats/kk/labels'
import { snapshot } from '../../src/io/patch'
import { sampleCard } from '../fixtures/kk'

const original = { pupilX: 0.125, pupilWidth: 0.25, pupilHeight: 0.75, pupilY: 0.5 }
const full = { ...original, hlDownY: 0.375, hlUpY: 0.625 }
const live = { face: true, eyes: true, pupils: true }

function card(
  edition: 'KK' | 'KK SP' | 'KKS',
  face: Record<string, unknown>,
  shake: unknown = false,
) {
  const status = encode(
    {
      version: '0.0.0',
      eyesYure: shake,
      eyesPtn: 0,
      eyesOpenMax: 0.5,
      mouthOpenMax: 0.25,
      eyesBlink: true,
    },
    { forceFloat32: true },
  )
  return snapshot(
    new Blob([sampleCard(edition, true, status, { ...face, extra: full }), Uint8Array.of(9, 8, 7)]),
  )
}

for (const edition of ['KK', 'KK SP'] as const) {
  it('patches ' + edition + ' pupil and highlight floats independently of key order', async () => {
    const source = card(edition, full)
    const asset = await inspectFile(source, 'source.png')
    expect(asset.eyesShaking).toBe(false)
    const fields = makerFields(asset)
    expect(pupilKeys.map((key) => fields.get(key)?.value)).toEqual([
      0.625, 0.375, 0.125, 0.5, 0.25, 0.75,
    ])
    const edits = pupilKeys.map((field, i) => ({ field, value: (i * 4 - 5) / 8 }))
    const target = card(edition, {
      ...full,
      hlUpY: -0.625,
      hlDownY: -0.125,
      pupilX: 0.375,
      pupilY: 0.875,
      pupilWidth: 1.375,
      pupilHeight: 1.875,
    })
    const { copy } = await prepareCopy(source, edits)
    expect(await copy.arrayBuffer()).toEqual(await target.blob.arrayBuffer())
    await verifyCopy(asset, copy, edits)
    expect(await matchesMakerAssembly(source, target, undefined, live)).toBe(true)
    expect(await matchesMakerAssembly(source, target, undefined, { face: true, eyes: true })).toBe(
      false,
    )
    expect(
      await matchesMakerAssembly(source, target, undefined, { face: true, pupils: true }),
    ).toBe(false)
    const changed = new Uint8Array(await copy.arrayBuffer())
    changed[changed.length - 1] = 1
    expect(await matchesMakerAssembly(source, snapshot(new Blob([changed])), undefined, live)).toBe(
      false,
    )
  })
}

it('keeps the original four-float layout without fabricating highlight fields', async () => {
  const face = { version: '0.0.1', ...original }
  const source = card('KK', face)
  const fields = makerFields(await inspectFile(source, 'source.png'))
  expect(pupilKeys.filter((key) => fields.has(key))).toEqual(pupilKeys.slice(2))
  const { copy } = await prepareCopy(source, [{ field: 'face.pupilY', value: -0.25 }])
  expect(await copy.arrayBuffer()).toEqual(
    await card('KK', { ...face, pupilY: -0.25 }).blob.arrayBuffer(),
  )
  await expect(prepareCopy(source, [{ field: 'face.hlUpY', value: 0 }])).rejects.toThrow()
  expect(await matchesMakerAssembly(source, source, undefined, live)).toBe(false)
})

it('preserves partial, non-float and unsupported layouts as opaque data', async () => {
  for (const source of [
    card('KKS', full),
    card('KK', original),
    card('KK', { ...full, pupilX: 1 }),
    card('KK', { version: '0.0.3', ...full }),
  ]) {
    const asset = await inspectFile(source, 'source.png')
    expect(asset.fields.filter((f) => pupilKeys.some((key) => f.id === key))).toEqual([])
    await expect(prepareCopy(source, [{ field: 'face.pupilHeight', value: 0 }])).rejects.toThrow()
  }
})

it('requires a verified stationary pupil state before reusing a live assembly', async () => {
  for (const shake of [true, 0, null]) {
    const source = card('KK', full, shake)
    const asset = await inspectFile(source, 'source.png')
    expect(asset.eyesShaking).toBe(shake === true ? true : undefined)
    expect(await matchesMakerAssembly(source, source, undefined, live)).toBe(false)
  }
})
