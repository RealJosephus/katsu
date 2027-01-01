import { encode } from '@msgpack/msgpack'
import { expect, it } from 'vitest'
import { inspectFile, prepareCopy } from '../../src/document/files'
import { matchesMakerAssembly } from '../../src/document/makerAssembly'
import { bindSkinLighting } from '../../src/document/makerSkinLighting'
import { changes, Workspace } from '../../src/document/workspace'
import { snapshot } from '../../src/io/patch'
import { sampleCard } from '../fixtures/kk'

const live = { face: true, eyes: true, skinLighting: true }
function card(
  edition: 'KK' | 'KK SP' | 'KKS',
  drawAddLine: unknown,
  powers = [0.25, 0.125, 0.875, 0.375],
) {
  const status = encode(
    { version: '0.0.0', eyesPtn: 0, eyesOpenMax: 0.25, mouthOpenMax: 0.375, eyesBlink: true },
    { forceFloat32: true },
  )
  const face = { detailPower: powers[0], cheekGlossPower: powers[1], drawAddLine: true }
  const body = {
    detailPower: powers[2],
    skinGlossPower: powers[3],
    drawAddLine,
    nested: { drawAddLine: true },
    bustWeight: 0.25,
  }
  return snapshot(new Blob([sampleCard(edition, false, status, face, body), Uint8Array.of(7, 8)]))
}

for (const edition of ['KK', 'KK SP'] as const) {
  it('binds each ' + edition + ' skin setting to its own card section and material', async () => {
    const source = card(edition, false)
    const asset = await inspectFile(source, 'source.png')
    const w = new Workspace()
    w.add([asset])
    const binding = bindSkinLighting(asset)
    const before = binding.select(w)
    expect(before).toEqual({
      face: { detailScale: 0.25, specularPower: 0.125 },
      body: { detailScale: 0.875, specularPower: 0.375, lineStrength: 0 },
    })
    w.begin('face.detailPower')
    w.move(-0.25)
    expect(binding.select(w)).toEqual({ ...before, face: { ...before.face, detailScale: -0.25 } })
    w.cancel()
    expect(binding.select(w)).toEqual(before)
    const values = [-0.25, 1.125, 1.375, -0.125]
    w.commitFields([
      { field: 'face.detailPower', value: values[0]! },
      { field: 'face.cheekGlossPower', value: values[1]! },
      { field: 'body.detailPower', value: values[2]! },
      { field: 'body.skinGlossPower', value: values[3]! },
      { field: 'body.drawAddLine', value: 1 },
    ])
    const after = binding.select(w)
    expect(after).toEqual({
      face: { detailScale: -0.25, specularPower: 1.125 },
      body: { detailScale: 1.375, specularPower: -0.125, lineStrength: 1 },
    })
    const { copy } = await prepareCopy(source, changes(w.selected!))
    expect(await copy.arrayBuffer()).toEqual(await card(edition, true, values).blob.arrayBuffer())
    const target = snapshot(copy)
    expect(await matchesMakerAssembly(source, target, undefined, live)).toBe(true)
    expect(await matchesMakerAssembly(source, target, undefined, { ...live, eyes: false })).toBe(
      false,
    )
    expect(await matchesMakerAssembly(source, target, undefined, { face: true, eyes: true })).toBe(
      false,
    )
    const undoLine = await prepareCopy(target, [{ field: 'body.drawAddLine', value: 0 }])
    expect(await undoLine.copy.arrayBuffer()).toEqual(
      await card(edition, false, values).blob.arrayBuffer(),
    )
    expect(
      await matchesMakerAssembly(target, snapshot(undoLine.copy), undefined, {
        face: true,
        eyes: true,
      }),
    ).toBe(false)
    const other = await prepareCopy(target, [{ field: 'body.bustWeight', value: 0.75 }])
    expect(await matchesMakerAssembly(source, snapshot(other.copy), undefined, live)).toBe(false)
    w.undo()
    expect(binding.select(w)).toEqual(before)
    w.redo()
    expect(binding.select(w)).toEqual(after)
    w.add([await inspectFile(target, 'reopened.png')])
    expect(() => binding.select(w)).toThrow('Unbound')
    expect(bindSkinLighting(w.selected!.asset).select(w)).toEqual(after)
  })
}

it('preserves unsupported skin flags and refuses partial material bindings', async () => {
  const edit = { field: 'body.drawAddLine', value: 1 }
  for (const source of [card('KKS', true), card('KK', 0), card('KK', null)]) {
    const asset = await inspectFile(source, 'source.png')
    expect(asset.fields.some((f) => f.id === edit.field)).toBe(false)
    await expect(prepareCopy(source, [edit])).rejects.toThrow('Unknown')
    expect(await matchesMakerAssembly(source, source, undefined, live)).toBe(false)
  }
  const source = card('KK', true)
  await expect(prepareCopy(source, [{ ...edit, value: 0.5 }])).rejects.toThrow('0 for off')
  const asset = await inspectFile(source, 'source.png')
  for (const key of [edit.field, 'face.detailPower', 'body.skinGlossPower']) {
    expect(() =>
      bindSkinLighting({ ...asset, fields: asset.fields.filter((f) => f.id !== key) }),
    ).toThrow('Missing')
  }
})
