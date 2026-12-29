import {
  AssetIndex,
  type AssetEntry,
  type AssetRef,
  type ControlTarget,
} from '../../src/assets/index'
import type { ActorRef, TrackRef } from '../../src/assets/bindings'

export {
  inspectBindings,
  type ActorRef,
  type Binding,
  type TrackRef,
} from '../../src/assets/bindings'
export type { AssetPackage, AssetRef } from '../../src/assets/index'

function actor(name: string, hand?: string): AssetEntry {
  const targets: ControlTarget[] = [
    { id: 'base', kind: 'root', path: '', channel: 'position' },
    { id: 'eyes', kind: 'gaze', path: 'head/gaze', channel: 'direction' },
    { id: 'wrist', kind: 'bone', path: 'left/hand', channel: 'position' },
  ]
  if (hand) targets.push({ id: hand, kind: 'work', path: 'left/hand', channel: 'position' })
  return { kind: 'character', path: 'cast/' + name + '.json', name, targets }
}

/** Reproducible binding inputs. Each source is the UTF-8 JSON of its entry list. */
export function mixedSample() {
  const index = new AssetIndex()
  function add(entry: AssetEntry, digest: string) {
    const entries = [entry]
    const { kind, path, name } = entry
    const size = new TextEncoder().encode(JSON.stringify(entries)).byteLength
    index.upsert({ token: path, version: '1', size, digest, entries })
    return { kind, path, name, version: '1', digest } satisfies AssetRef
  }
  const original = add(
    actor('Rowan', 'left-ik'),
    '36dea628feeae4b31831193e63ce03142fccd4bffe4d7308f33596c602f58d49',
  )
  const replacement = add(
    actor('Sage', 'left-effector'),
    '7ba3a7990bee18341b6606dead03e9be9903fd865290c1d8b69ad8f93a9a84ef',
  )
  const incomplete = add(
    actor('Ash'),
    '1debb747f2e498daf5e2554abbbb632e9fee4a3745ee1e9ed7da227986ae0cb1',
  )
  const pose = add(
    { kind: 'pose', path: 'poses/hold.json', name: 'Hold' },
    '951dc083a4c270c98361eca1dce9cfa047787ccf45349aa9b895bce9ac3f292f',
  )
  const motion = add(
    { kind: 'motion', path: 'clips/reach.json', name: 'Reach', dependencies: [pose] },
    '2923d4053d56f4bec088652f4b69d03f3ad2f895284c167a7730103f2c026581',
  )
  const actors = [
    { id: 'actor-1', name: 'Rowan', asset: original },
    { id: 'actor-2', name: 'Rowan', asset: original },
  ] as const satisfies readonly ActorRef[]
  const tracks = [
    {
      id: 'reach',
      actorId: 'actor-2',
      kind: 'work',
      path: 'left/hand',
      channel: 'position',
      resource: motion,
    },
    { id: 'prop', actorId: 'actor-2', kind: 'bone', path: 'left/hand', channel: 'position' },
    { id: 'gaze', actorId: 'actor-2', kind: 'gaze', path: 'head/gaze', channel: 'direction' },
    { id: 'placement', actorId: 'actor-1', kind: 'root', path: '', channel: 'position' },
  ] as const satisfies readonly TrackRef[]
  return {
    index,
    actors,
    tracks,
    original,
    replacement,
    incomplete,
    dependency: index.get(pose.path)!,
  }
}
