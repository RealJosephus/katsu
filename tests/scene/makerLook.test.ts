import { expect, it } from 'vitest'
import type { Quaternion } from '../../src/assets/transforms'
import { bindMakerLook, type MakerLookRig } from '../../src/scene/makerLook'
import { makerMatrix, type MakerNode } from '../../src/scene/makerPose'
import { forward } from '../../src/scene/lookMath'
import { inspectFile } from '../../src/document/files'
import { Workspace } from '../../src/document/workspace'
import { lookLabels, lookSetting, type LookPart } from '../../src/formats/kk/tracking'
import { snapshot } from '../../src/io/patch'
import { bindPreviewLook } from '../../src/web/legacy/maker/look'
import { trackingCard } from '../fixtures/kk'

const nodes: MakerNode[] = []
function add(name: string, parent: number, x = 0, z = 0) {
  return nodes.push({ name, parent, local: Float32Array.of(x, 0, z, 0, 0, 0, 1, 1, 1, 1) }) - 1
}
const spine = add('spine', -1)
const neck = add('neck', spine),
  head = add('head', neck)
const anchor = add('cf_s_head', head)
const aim = add('aim', anchor)
const baseAnchor = add('cf_s_spine03', spine)
const base = add('base', baseAnchor)
const reference = add('reference', neck)
add('N_EyesLookTarget', add('N_EyesLookTargetP', anchor))
add('N_NeckLookTarget', add('N_NeckLookTargetP', baseAnchor))
const root = add('root', anchor, 0, 0.4)
const center = add('center', root)
const left = add('left', center, -0.1),
  right = add('right', center, 0.1)
const pupil = add('pupil', right, 0, 0.2)
const identity: Quaternion = [0, 0, 0, 1]
const ref = { original: identity, parent: identity }
const limits = { minimum: -60, maximum: 60, up: -35, down: 35 }
const common = { speed: 5, horizontalLimit: 100, verticalLimit: 90 }
function point(i: number) {
  const path = []
  for (let j = i; j >= 0; j = nodes[j]!.parent) path.unshift(nodes[j]!.name)
  return { id: BigInt(i), path }
}
function bone(i: number) {
  return { name: nodes[i]!.name, id: BigInt(i), object: BigInt(i + 32) }
}
const rig: MakerLookRig = {
  gaze: {
    root: bone(root),
    center: bone(center),
    left: bone(left),
    right: bone(right),
    forward,
    up: [0, 1, 0],
    correct: false,
    spacing: 0.1,
    away: 0.5,
    references: [ref, ref],
    states: [3, 1, 4, 2].map((lookType) => ({
      ...common,
      lookType,
      limits,
      threshold: 0,
      multiplier: 1,
      maxDifference: 180,
      frontDistance: 10,
      nearDistance: 1,
    })),
  },
  neck: {
    neck: point(neck),
    head: point(head),
    aim: point(aim),
    base: point(base),
    reference: point(reference),
    blend: 1,
    duration: 0.5,
    curve: [0, 1].map((time) => ({ time, value: time, inTangent: 1, outTangent: 1 })),
    states: [3, 1, 2, 0].map((lookType) => ({
      ...common,
      lookType,
      head: limits,
      neck: limits,
      margin: 10,
      away: 4,
    })),
  },
}
function input() {
  const local = Float64Array.from(nodes.flatMap((n) => [...n.local]))
  const world: Float64Array[] = []
  for (const [i, node] of nodes.entries()) world.push(makerMatrix(node, local, i, world))
  return { local, world }
}
const settings = { eyes: 0, neck: 1, eyesRate: 0.7, neckRate: 1 }
it('aims both eyes from their turned positions and updates skinning below each eye', () => {
  const pose = input()
  const step = bindMakerLook(nodes, rig)
  const first = step(pose, settings, [1, 0, 1], 0.5)
  const angle = (Math.atan(0.1 / (Math.SQRT2 - 0.4)) * 180) / Math.PI
  expect(first.eyes[0].horizontal).toBeCloseTo(angle, 3)
  expect(first.eyes[1].horizontal).toBeCloseTo(-angle, 3)
  expect(first.world[right]![12]).toBeCloseTo(0.5 * Math.SQRT1_2, 6)
  const x = first.world[right]![12]! + 0.2 * Math.sin(((45 - angle) * Math.PI) / 180)
  expect(first.world[pupil]![12]).toBeCloseTo(x, 6)
  expect(first.world[base]).toBe(pose.world[base])
  expect(first.material.left).toBe(0)
  expect(first.rates.left).toBeCloseTo(angle / 60, 5)
  const second = step(pose, settings, forward, 0.5)
  expect(second.material).toEqual(first.rates)
  expect(second.rates).not.toEqual(first.rates)
  expect(second.world[head]).toEqual(pose.world[head])
  expect(pose).toEqual(input())
  expect(first.world[pupil]![12]).toBeCloseTo(x, 6)
})

it('moves the directional eye target with the head while retaining the body anchor', () => {
  const pose = input(),
    step = bindMakerLook(nodes, rig)
  const a = step(pose, { ...settings, eyes: 1, neck: 4 }, [10, 0, 0], 0.5)
  expect(a.neckTarget.position).toEqual([1, Math.fround(0.27), Math.fround(0.8)])
  expect(a.eyeTarget.position[0]).toBeGreaterThan(1)
  expect(a.eyeTarget.position[2]).toBeLessThan(2)
  const b = step(pose, { ...settings, eyes: 9, neck: 10 }, [0, 0, 0.5], 0.1)
  expect(b.goal).toMatchObject({ outside: true, away: false })
  expect(b.neck.elapsed).toBe(Math.fround(0.1))
  expect(b.material).toEqual(a.rates)
  const c = step(pose, { ...settings, eyes: 9, neck: 10 }, [1, 0, 1], 0.1)
  expect(c.goal).toMatchObject({ outside: false, away: true })
  expect(c.material).toEqual(b.rates)
})

it('refuses ambiguous joints, detached eyes, mismatched paths and incompatible tables', () => {
  const changed = (i: number, parent: number) =>
    nodes.map((n, j) => (i === j ? { ...n, parent } : n))
  expect(() => bindMakerLook([...nodes, nodes[left]!], rig)).toThrow(/joint/)
  expect(() => bindMakerLook(changed(aim, head), rig)).toThrow(/joint/)
  expect(() => bindMakerLook(changed(left, root), rig)).toThrow(/Disconnected/)
  expect(() => bindMakerLook(changed(right, left), rig)).toThrow(/branches/)
  expect(() => bindMakerLook(changed(center, right), rig)).toThrow(/Unordered/)
  expect(() => bindMakerLook(nodes, { ...rig, gaze: { ...rig.gaze, states: [] } })).toThrow(
    /patterns/,
  )
})

it('sleeps only after the delayed rates catch up and resumes from a fresh clock', async () => {
  const asset = await inspectFile(snapshot(new Blob([trackingCard()])), 'Actor.png')
  const workspace = new Workspace()
  workspace.add([asset])
  const menu = (part: LookPart) =>
    lookLabels[part].map((label, id) => {
      const { pattern, target } = lookSetting(part, id)
      return { label, id, pattern, target, adjustable: target !== 0 }
    })
  const menus = { eyes: menu('eyes'), neck: menu('neck') }
  const look = bindPreviewLook(workspace, asset, nodes, { ...rig, menus })
  const pose = input()
  const start = look.advance(pose, forward, 50)
  expect(start.material.left).toBe(0)
  const turning = look.advance(pose, forward, 300)
  expect(look.active).toBe(true)
  expect(turning.rates.left).toBeGreaterThan(0)
  expect(turning.material).toEqual(start.rates)
  const complete = look.advance(pose, forward, 550)
  expect(complete.material).toEqual(turning.rates)
  expect(complete.world).toBe(turning.world)
  expect(look.active).toBe(false)
  expect(look.advance(pose, forward, 1000)).toBe(complete)
  workspace.commitFields([{ field: 'status.neckLook', value: 1 }])
  look.changed(10000)
  const turn = look.advance(pose, [1, 0, 1], 10020)
  expect(turn.neck.elapsed).toBe(Math.fround(0.02))
  expect(look.active).toBe(true)
  look.suspend()
  expect(look.advance(pose, [1, 0, 1], 30000).neck.elapsed).toBe(turn.neck.elapsed)
})
