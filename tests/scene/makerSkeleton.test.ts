import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import { createBlockDecoder } from '../../src/assets/blocks'
import { memorySource } from '../../src/io/source'
import { readMakerSkeleton } from '../../src/scene/makerSkeleton'
import { readMakerHeadRig } from '../../src/scene/makerHead'
import { mountMakerHead } from '../../src/scene/makerHeadMount'
import { headFixture, headMasks, selection } from '../assets/headFixture'
import { skeletonFixture } from '../assets/skeletonFixture'

const decode = await createBlockDecoder(await readFile('src/assets/generated/blocks.wasm'))
const load = (fault?: Parameters<typeof skeletonFixture>[0], signal?: AbortSignal) =>
  readMakerSkeleton(memorySource(skeletonFixture(fault)), decode, signal)

it('attaches both exports to the skinned head and keeps original bone namespaces', async () => {
  const { nodes, body, head, anchor, socket, rootBone, tongue, indices } = await load()
  expect(nodes.length).toBe(indices.size)
  expect(indices.get(500n)).toBe(anchor)
  expect(nodes[anchor]?.parent).toBe(socket)
  expect(nodes[tongue]?.parent).toBe(socket)
  expect(body.nodes.get('cf_s_head')).toBe(socket)
  expect(body.nodes.get('cf_j_hips')).toBe(rootBone)
  expect(body.nodes.get('cf_t_root')).toBeUndefined()
  expect(body.nodes.get('cf_j_tang_01')).not.toBe(tongue + 1)
  expect(body.nodes.has('cf_J_N_FaceRoot')).toBe(false)
  expect(head.nodes.get('p_cf_head_bone')).toBe(anchor)
  expect(head.nodes.has('cf_j_tang_01')).toBe(false)
  expect(head.rootBone).toBe(rootBone)
  expect(head.nodeCount).toBe(nodes.length)
  expect(body.nodeCount).toBe(nodes.length)
  const rig = await readMakerHeadRig(
    memorySource(headFixture()),
    memorySource(headMasks()),
    selection(200),
    decode,
  )
  const mounted = mountMakerHead(rig, nodes, anchor, rootBone)
  expect(mounted.joints.get('joint17')).toBe(head.nodes.get('joint17'))
  expect(mounted.nodes[mounted.root]?.parent).toBe(anchor)
  expect(mounted.nodes[tongue]).toBe(nodes[tongue])
  expect(nodes.some((n) => n.name === 'ct_head')).toBe(false)
})

it('rejects invalid anchors and cannot substitute another exported root', async () => {
  await expect(load('missing')).rejects.toThrow('cf_J_N_FaceRoot')
  await expect(load('ambiguous')).rejects.toThrow('Ambiguous Maker skeleton')
  await expect(load('wrongRoot')).rejects.toThrow('skeleton root')
  await expect(load(undefined, AbortSignal.abort())).rejects.toThrow()
})
