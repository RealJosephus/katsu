import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { readMakerHeadRig } from '../../src/assets/makerHead'
import { memorySource } from '../../src/io/source'
import { headFixture, headMasks, selection } from './headFixture'

const decoder = readFile('src/assets/generated/blocks.wasm').then(createBlockDecoder)

it('routes two controllers and identically named joints through the selected prefab root', async () => {
  const source = memorySource(headFixture())
  const masks = memorySource(headMasks())
  for (const id of [200, 201] as const) {
    const rig = await readMakerHeadRig(source, masks, selection(id), await decoder)
    const base = BigInt(id) * 1000n
    expect(rig.root.pathId).toBe(base)
    expect(rig.hierarchy.nodes.size).toBe(60)
    expect(rig.joints.size).toBe(59)
    expect(rig.joints.get('joint0')).toBe(base + 101n)
    expect(rig.curves.bindings).toHaveLength(89)
    expect(rig.curves.tracks.size).toBe(id === 200 ? 94 : 95)
    expect(rig.curves.bindings[0]!.keys[9]).toBe(id === 200 ? 3 : 4)
    expect(rig.face.targets.map((t) => t.objectId)).toEqual([base + 1n, base + 2n, base + 3n])
  }
})

it('rejects crossed tracks, controllers, duplicate joints and foreign expression targets', async () => {
  const masks = memorySource(headMasks())
  const decode = await decoder
  for (const [fault, reason] of [
    ['target', 'outside'],
    ['ambiguous', 'one Maker head face controller'],
    ['root', 'head root'],
    ['animation', 'head animation'],
    ['tracks', 'curve layout'],
    ['duplicate', 'Ambiguous Maker head transform'],
    ['missing', 'Missing Maker head transform'],
  ] as const) {
    const source = memorySource(headFixture(fault))
    await expect(readMakerHeadRig(source, masks, selection(200), decode)).rejects.toThrow(reason)
    expect((await readMakerHeadRig(source, masks, selection(201), decode)).joints.size).toBe(59)
  }
  const source = memorySource(headFixture())
  for (const change of [
    { id: 202 },
    { prefab: selection(201).prefab },
    { shape: selection(201).shape },
  ])
    await expect(
      readMakerHeadRig(source, masks, { ...selection(200), ...change }, decode),
    ).rejects.toThrow('selection')
  await expect(
    readMakerHeadRig(source, masks, selection(200), decode, AbortSignal.abort()),
  ).rejects.toThrow(/abort/i)
})
