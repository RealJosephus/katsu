import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectFile, prepareCopy, verifyCopy } from '../../src/document/files'
import { makerBustStatus, replaceMakerCard } from '../../src/document/maker'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { Workspace, changes } from '../../src/document/workspace'
import { snapshot } from '../../src/io/patch'
import { sampleCard } from '../fixtures/kk'

function flags(left: number, right: number) {
  return [
    2,
    9,
    [left, right].flatMap((bits) => Array.from({ length: 9 }, (_, i) => Boolean(bits & (1 << i)))),
  ]
}

function card(edition: 'KK' | 'KK SP' | 'KKS', status: Record<string, unknown> = {}) {
  const section = encode(
    {
      version: '0.0.0',
      nested: { disableBustShapeMask: flags(0, 0), nipStandRate: 0.25 },
      eyesOpenMax: 0.625,
      eyesBlink: true,
      mouthOpenMax: 0.125,
      disableBustShapeMask: flags(1, 256),
      nipStandRate: 0.375,
      ...status,
    },
    { forceFloat32: true },
  )
  return snapshot(new Blob([sampleCard(edition, true, section), Uint8Array.of(42, 0, 9)]))
}

for (const edition of ['KK', 'KK SP'] as const) {
  it(
    'patches the two rectangular mask rows and the rate independently for ' + edition,
    async () => {
      const source = card(edition)
      const asset = await inspectFile(source, 'source.png')
      const workspace = new Workspace()
      workspace.add([asset])
      expect(makerBustStatus(workspace)).toEqual({ left: 1, right: 256, standRate: 0.375 })
      expect(asset.fields.filter((field) => /^[bf]\d+$/.test(field.id))).toHaveLength(96)
      const edits = [
        { field: 'status.disableBustShapeMask.0.8', value: 1 },
        { field: 'status.disableBustShapeMask.1.8', value: 0 },
        { field: 'status.disableBustShapeMask.1.0', value: 1 },
        { field: 'status.nipStandRate', value: 0.75 },
      ]
      const expected = card(edition, { disableBustShapeMask: flags(257, 1), nipStandRate: 0.75 })
      const { copy } = await prepareCopy(source, edits)
      expect(await copy.arrayBuffer()).toEqual(await expected.blob.arrayBuffer())
      await verifyCopy(asset, copy, edits)
      await expect(verifyCopy(asset, copy, edits.slice(1))).rejects.toThrow()
      expect(await matchesMakerAssembly(source, expected, undefined, { face: true })).toBe(false)
      for (const edit of [
        { field: edits[0]!.field, value: 0.5 },
        { field: 'status.nipStandRate', value: -0.125 },
        { field: 'status.nipStandRate', value: 1.125 },
      ])
        await expect(prepareCopy(source, [edit])).rejects.toThrow()
    },
  )
}

it('retains edited Status across Maker replacement, save and history', async () => {
  const workspace = new Workspace()
  const original = await inspectFile(card('KK'), 'first.png')
  const next = await inspectFile(
    card('KK', { disableBustShapeMask: flags(511, 0), nipStandRate: 0.25 }),
    'next.png',
  )
  workspace.add([original])
  workspace.commitFields([
    { field: 'status.disableBustShapeMask.1.3', value: 1 },
    { field: 'status.nipStandRate', value: 0.875 },
  ])
  const active = { left: 1, right: 264, standRate: 0.875 }
  replaceMakerCard(workspace, next, workspace.capture())
  expect(makerBustStatus(workspace)).toEqual(active)
  const { copy } = await prepareCopy(next.source, changes(workspace.selected!))
  const reopened = new Workspace()
  reopened.add([await inspectFile(snapshot(copy), 'saved.png')])
  expect(makerBustStatus(reopened)).toEqual(active)
  workspace.undo()
  expect(workspace.selected!.asset).toBe(original)
  expect(makerBustStatus(workspace)).toEqual(active)
  workspace.undo()
  expect(makerBustStatus(workspace)).toEqual({ left: 1, right: 256, standRate: 0.375 })
  workspace.redo()
  workspace.redo()
  expect(workspace.selected!.asset).toBe(next)
  expect(makerBustStatus(workspace)).toEqual(active)
})

it('preserves unknown Status layouts without exposing partial mask edits', async () => {
  for (const source of [
    card('KKS'),
    card('KK', { version: '0.0.1' }),
    card('KK', { disableBustShapeMask: [9, 2, Array(18).fill(true)] }),
    card('KK', { disableBustShapeMask: [2, 9, Array(17).fill(true)] }),
    card('KK', { disableBustShapeMask: [2, 9, Array(18).fill(1)] }),
    card('KK', { nipStandRate: 1.125 }),
    card('KK', { nipStandRate: 0 }),
    card('KK', { disableBustShapeMask: null }),
  ]) {
    const asset = await inspectFile(source, 'unknown.png')
    expect(
      asset.fields.some(
        ({ id }) => id.includes('disableBustShapeMask') || id === 'status.nipStandRate',
      ),
    ).toBe(false)
    await expect(
      prepareCopy(source, [{ field: 'status.nipStandRate', value: 0.5 }]),
    ).rejects.toThrow()
  }
})
