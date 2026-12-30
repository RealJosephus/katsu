import { expect, test } from '@playwright/test'
import { linkedBundle, serializedBundle } from '../tests/assets/linkedBundle'
import { child, parent, rigFixture } from '../tests/assets/rigFixture'
import { studioTables, tableId } from '../tests/fixtures/studioTable'
import { openRuntime } from './browser'
import { archive } from '../tests/assets/archive'
import { animationId, animatorFile } from '../tests/fixtures/animator'

test('transfers the selected Animator state and runtime curves through the worker', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async (data) => {
      const { run, snapshot } = window.runtime
      const signal = new AbortController().signal
      const file = new File([Uint8Array.from(data)], 'moving.unity3d')
      const { asset } = await run({ kind: 'open', source: snapshot(file), name: file.name }, signal)
      const { state, clip } = await run(
        {
          kind: 'transformAnimation',
          source: asset.source,
          inspection: asset.inspection,
          directory: asset.bundle!,
          ordinal: 0,
          gameObjectId: 10n,
        },
        signal,
      )
      return [
        String(state.clipId),
        state.paths.get(456),
        state.speed,
        clip.name,
        clip.bindings.length,
        clip.dense.values[5],
        clip.constant[1],
        clip.stream[2]?.[0]?.d,
      ]
    },
    [...serializedBundle(animatorFile())],
  )
  expect(result).toEqual([String(animationId), 'Arm/Tip', 0.5, 'Lift', 3, 1, 2, 4])
})

test('opens the exact Studio package member and its prefab in workers', async ({ page }) => {
  await openRuntime(page)
  const { bytes } = archive([
    {
      name: 'manifest.xml',
      bytes: Buffer.from('<manifest schema-ver="1"><guid>room.set</guid></manifest>'),
    },
    {
      name: 'abdata/studio/info/ItemList_00.csv',
      method: 8,
      bytes: Buffer.from(
        'No\n8,6,2,Desk,,room.unity3d,Joint \u2605,,False,False,False,False,False,False,False,True',
      ),
    },
    { name: 'abdata/studio/info/ItemBoneList_06_02.csv', bytes: Buffer.from('No\n8,Joint \u2605') },
    { name: 'abdata/room.unity3d', bytes: serializedBundle(rigFixture().bytes) },
  ])
  const result = await page.evaluate(
    async (data) => {
      const { run, snapshot } = window.runtime
      const signal = new AbortController().signal
      const file = new File([Uint8Array.from(data)], 'room.zipmod')
      const { asset: pack } = await run(
        { kind: 'open', source: snapshot(file), name: file.name },
        signal,
      )
      const input = { source: pack.source, inspection: pack.inspection }
      const { items } = await run(
        { kind: 'studioItemPackage', includeBones: true, ...input },
        signal,
      )
      const item = items.entries[0]!
      const { asset } = await run({ kind: 'member', ...input, ...item.member! }, signal)
      const { hierarchy } = await run(
        {
          kind: 'hierarchy',
          source: asset.source,
          inspection: asset.inspection,
          directory: asset.bundle!,
          ordinal: 0,
        },
        signal,
      )
      const root = hierarchy.nodes.get(hierarchy.roots[0]!)!
      return [
        items.guid,
        item.number,
        item.member!.ordinal,
        pack.members![item.member!.ordinal]!.localOffset === item.member!.offset,
        item.asset === root.name,
        items.bones[0]?.names[0] === hierarchy.nodes.get(root.children[0]!)?.name,
        String(root.id),
      ]
    },
    [...bytes],
  )
  expect(result).toEqual(['room.set', 8, 0, true, true, true, String(parent)])
})

test('reads one named Studio table through a bundle worker', async ({ page }) => {
  await openRuntime(page)
  const rows = [
    ['Number', 'Joint'],
    ['7', 'arm'],
    ['8', ''],
  ]
  const data = serializedBundle(studioTables([{ name: 'Bone_00', rows }]))
  const result = await page.evaluate(
    async (bytes) => {
      const { run, snapshot } = window.runtime
      const signal = new AbortController().signal
      const file = new File([Uint8Array.from(bytes)], 'tables.unity3d')
      const { asset } = await run({ kind: 'open', source: snapshot(file), name: file.name }, signal)
      const { table } = await run(
        {
          kind: 'studioTable',
          source: asset.source,
          inspection: asset.inspection,
          directory: asset.bundle!,
          ordinal: 0,
          name: 'Bone_00',
        },
        signal,
      )
      return { pathId: String(table.pathId), rows: table.rows }
    },
    [...data],
  )
  expect(result).toEqual({ pathId: String(tableId), rows })
})

test('loads only item sheets from the selected info bundle in the worker', async ({ page }) => {
  await openRuntime(page)
  const rows = [
    ['No'],
    [
      '8',
      '2',
      '6',
      'Bell',
      'base',
      'props.unity3d',
      'bell',
      '',
      'FALSE',
      'FALSE',
      'FALSE',
      'FALSE',
      'FALSE',
      'FALSE',
      'FALSE',
      'TRUE',
    ],
  ]
  const data = serializedBundle(
    studioTables([
      { name: 'ItemGroup_00', rows },
      { name: 'ItemList_00_02_06', rows },
    ]),
  )
  const result = await page.evaluate(
    async (bytes) => {
      const { run, snapshot } = window.runtime
      const signal = new AbortController().signal
      const file = new File([Uint8Array.from(bytes)], '00.unity3d')
      const { asset } = await run({ kind: 'open', source: snapshot(file), name: file.name }, signal)
      const { lists } = await run(
        {
          kind: 'studioItemLists',
          source: asset.source,
          inspection: asset.inspection,
          directory: asset.bundle!,
          ordinal: 0,
        },
        signal,
      )
      return lists.map((list) => [
        String(list.pathId),
        list.name,
        list.entries.map((e) => [e.number, e.asset, e.scalable]),
      ])
    },
    [...data],
  )
  expect(result).toEqual([[String(tableId + 1n), 'ItemList_00_02_06', [[8, 'bell', true]]]])
})

test('loads a complete Transform tree in the worker without opening a renderer', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async (data) => {
      const { run, snapshot } = window.runtime
      const signal = new AbortController().signal
      const file = new File([Uint8Array.from(data)], 'bones.bundle')
      const { asset } = await run({ kind: 'open', source: snapshot(file), name: file.name }, signal)
      const input = {
        source: asset.source,
        inspection: asset.inspection,
        directory: asset.bundle!,
        ordinal: 0,
      }
      const { hierarchy } = await run({ kind: 'hierarchy', ...input }, signal)
      const root = hierarchy.nodes.get(hierarchy.roots[0]!)!
      const joint = hierarchy.nodes.get(root.children[0]!)!
      return {
        count: hierarchy.nodes.size,
        ids: [root.id, joint.id, joint.parent].map(String),
        position: joint.position,
        rotation: joint.rotation,
        scale: root.scale,
      }
    },
    [...serializedBundle(rigFixture().bytes)],
  )
  expect(result).toEqual({
    count: 2,
    ids: [parent, child, parent].map(String),
    position: [1, 2, -1],
    rotation: [0, 0, 1, 0],
    scale: [2, 3, -4],
  })
})

test('follows local references, identifies missing targets and rejects another resource owner', async ({
  page,
}) => {
  await openRuntime(page)
  const result = await page.evaluate(
    async (data) => {
      const { run, snapshot } = window.runtime
      const url = '/assets/resource.js'
      const { locateResource }: typeof import('../src/assets/resource') = await import(url)
      const signal = new AbortController().signal
      const file = new File([Uint8Array.from(data)], 'scene.bundle', {
        type: 'application/octet-stream',
      })
      const { asset } = await run({ kind: 'open', source: snapshot(file), name: file.name }, signal)
      const directory = asset.bundle!
      const input = { source: asset.source, inspection: asset.inspection, directory, ordinal: 0 }
      const { objects } = await run({ kind: 'objects', ...input }, signal)
      async function inspect(id: bigint) {
        const record = objects.find((o) => o.pathId === id.toString())!
        return run(
          { kind: 'links', ...input, pathId: id, offset: record.offset, length: record.length },
          signal,
        )
      }
      const north = await inspect(7n)
      const { pointers, streams } = north.links
      const peer = pointers.find((p) => p.field === 'peer' && p.kind === 'local')!
      const target = locateResource(directory, 0, streams[0]!)
      const stream = await run({ kind: 'logical', ...input, ...target }, signal)
      const south = await inspect(peer.pathId)
      let issue: string | null = null
      try {
        locateResource(directory, 0, south.links.streams[0]!)
      } catch (error) {
        if (!(error instanceof Error)) throw error
        issue = error.message
      }
      const self = south.links.pointers.filter(
        (p) => p.kind === 'local' && p.pathId === south.links.pathId,
      )
      const restored = await inspect(north.links.pathId)
      const again = locateResource(directory, 0, restored.links.streams[0]!)
      return {
        objects: objects.map((o) => o.pathId),
        type: north.tree[0]!.type,
        pathFields: north.tree.filter((n) => n.name === 'm_PathID').length,
        names: [north.links.name, south.links.name, restored.links.name],
        ids: [north.links.pathId, south.links.pathId, restored.links.pathId].map((id) =>
          id.toString(),
        ),
        pointers: pointers.map((p) => ({
          field: p.field,
          kind: p.kind,
          id: p.pathId.toString(),
          external: p.external?.path ?? null,
        })),
        missing: pointers.filter((p) => p.kind === 'missing').map((p) => p.field),
        peer: peer.target,
        south: south.links.range,
        self: self.map((p) => p.target),
        issue,
        target,
        again,
        bytes: [...stream.bytes],
      }
    },
    [...linkedBundle()],
  )
  const peer = '-9007199254740993'
  expect(result.objects).toEqual(['7', peer])
  expect(result.type).toBe('MonoBehaviour')
  expect(result.pathFields).toBe(4)
  expect(result.names).toEqual(['North', 'South', 'North'])
  expect(result.ids).toEqual(['7', peer, '7'])
  expect(result.pointers).toEqual([
    { field: 'peer', kind: 'local', id: peer, external: null },
    { field: 'absent', kind: 'missing', id: '55', external: null },
    { field: 'empty', kind: 'null', id: '0', external: null },
    { field: 'shared', kind: 'external', id: '7', external: 'shared.assets' },
  ])
  expect(result.missing).toEqual(['absent'])
  expect(result.peer).toEqual(result.south)
  expect(result.self).toEqual([result.south])
  expect(result.target).toMatchObject({ ordinal: 1, range: { offset: 3, length: 5 } })
  expect(Buffer.from(result.bytes)).toEqual(Buffer.from('LIMEx'))
  expect(result.issue).toContain('archive path does not match the serialized owner')
  expect(result.again).toEqual(result.target)
})
