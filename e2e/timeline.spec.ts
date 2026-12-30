import { test, expect } from '@playwright/test'
import { encode } from '@msgpack/msgpack'
import { readFile } from 'node:fs/promises'
import { writeStudio } from '../src/formats/studio/extension'
import { snapshot } from '../src/io/patch'
import { sampleTimeline } from '../tests/fixtures/timeline'
import { sampleControls } from '../tests/fixtures/controls'
import { sampleStudioWithFolders } from '../tests/fixtures/studio'
import { routeScene } from '../tests/fixtures/route'
import { openRuntime } from './browser'

test('cold starts route motion before the native constraints and clock restore', async ({
  page,
}) => {
  const file = await routeScene('1.0.4.2')
  const constraints =
    '<constraints version="1.2.1.5"><constraint enabled="true" uniqueLoadId="0" ' +
    'parentObjectIndex="1" parentPath="" childObjectIndex="2" childPath="" position="true" ' +
    'positionOffsetX="0" positionOffsetY="0" positionOffsetZ="0" rotation="false" scale="false"/></constraints>'
  const sceneInfo =
    '<root duration="2" timeScale="0.5"><interpolable owner="Timeline" id="timeScale">' +
    '<keyframe time="0" value="0.25"/></interpolable>' +
    '<interpolable owner="NodesConstraints" id="constraintEnabled" parameter="0">' +
    '<keyframe time="0" value="true"/><keyframe time="0.75" value="false"/>' +
    '<keyframe time="1.25" value="true"/></interpolable></root>'
  const linked = await writeStudio(snapshot(new Blob([Uint8Array.from(file)])), {
    folders: [{ key: 903, name: 'Follow' }],
    plugin: { name: 'nodesConstraints', value: encode([0, { constraints }]) },
  })
  const data = await writeStudio(snapshot(linked), {
    plugin: { name: 'timeline', value: encode([0, { sceneInfo }]) },
  })
  await openRuntime(page)
  const result = await page.evaluate(
    async (bytes) => {
      const { snapshot, run } = window.runtime
      const source = snapshot(new File([Uint8Array.from(bytes)], 'Loaded.png'))
      const signal = new AbortController().signal
      const { asset } = await run({ kind: 'open', source, name: 'Loaded.png' }, signal)
      const input = { source, inspection: asset.inspection }
      const { animation } = await run({ kind: 'sceneAnimation', ...input }, signal)
      const index = animation.routeIndex.get(10)!
      const { controls } = await run({ kind: 'routeControls', ...input, index }, signal)
      const rig = '/timeline/studioRig.js',
        route = '/timeline/studioRouteMotion.js',
        studio = '/timeline/studio.js',
        playback = '/timeline/studioScenePlayback.js'
      const { studioHierarchy, mountStudioMotion }: typeof import('../src/timeline/studioRig') =
        await import(rig)
      const { studioRouteMotion }: typeof import('../src/timeline/studioRouteMotion') =
        await import(route)
      const { studioMotion }: typeof import('../src/timeline/studio') = await import(studio)
      const { studioScenePlayback }: typeof import('../src/timeline/studioScenePlayback') =
        await import(playback)
      const ticks: import('../src/timeline/studioScenePlayback').StudioSceneTick[] = Array.from(
        { length: 26 },
        (_, j) => ({
          time: { numerator: BigInt(j), denominator: 1n },
          unscaledSeconds: 1,
        }),
      )
      ticks[21] = { ...ticks[21]!, timeline: 'play' }
      ticks[23] = { ...ticks[23]!, timeline: { seek: 0.875 } }
      ticks[24] = { ...ticks[24]!, timeline: { seek: 1.25 } }
      const sequence = studioScenePlayback(animation, ticks)
      const tree = studioHierarchy(
        animation.objects,
        () => ['position', 'rotation'],
        undefined,
        (m, o) => (o.kind === 4 ? studioRouteMotion(m, controls, sequence.steps) : undefined),
      )
      const motion = studioMotion(animation.tracks, { ...animation, sceneId: 'loaded' })
      const program = mountStudioMotion(motion, 'loaded', tree.mounts)
      const target = program.channels.get('object/903')!.position
      const path = program.channels.get('object/10/route/children')!.position
      return Array.from(sequence.replay(program), (s) => ({
        writer: s.frame.writer(target)?.id ?? null,
        held: s.frame.value(target),
        path: s.frame.value(path),
        seconds: s.step.seconds,
        registered: !!s.constraints,
        issues: [...s.update.issues, ...s.frame.issues],
      }))
    },
    Array.from(new Uint8Array(await data.arrayBuffer())),
  )
  expect(result.flatMap((r) => r.issues)).toEqual([])
  expect(result.findIndex((r) => r.registered)).toBe(8)
  expect(result.findIndex((r) => r.writer)).toBe(9)
  // Elastic easing undershoots at both registration and the first guide pass.
  // The clamped position leaves the origin on the following step.
  expect(result[8]!.path).toEqual([0, 0, 0])
  expect(result[9]!.path).toEqual([0, 0, 0])
  for (let j = 9; j <= 22; j++) expect(result[j]!.held).toEqual(result[j - 1]!.path)
  expect(result[10]!.path).toEqual([
    expect.closeTo(-0.00882834, 6),
    expect.closeTo(0.00882834, 6),
    expect.closeTo(0.01324251, 6),
  ])
  expect(result[10]!.held).not.toEqual(result[10]!.path)
  expect(result[11]!.held).not.toEqual(result[11]!.path)
  expect(result.slice(20).map((r) => r.seconds)).toEqual([1, 0.5, 0.5, 0.25, 0.25, 0.25])
  expect(result.slice(22).map((r) => r.writer)).toEqual([
    'nodesConstraints/0',
    null,
    null,
    'nodesConstraints/0',
  ])
})

test('plays a worker-loaded route and rejects indices from a previous snapshot', async ({
  page,
}) => {
  await openRuntime(page)
  const data = await routeScene('1.0.4.2')
  const result = await page.evaluate(async (bytes) => {
    const { run, snapshot } = window.runtime
    const file = new File([Uint8Array.from(bytes)], 'Route.png')
    const source = snapshot(file)
    const signal = new AbortController().signal
    const { asset } = await run({ kind: 'open', source, name: file.name }, signal)
    const input = { source, inspection: asset.inspection }
    const { animation } = await run({ kind: 'sceneAnimation', ...input }, signal)
    const index = animation.routeIndex.get(10)!
    const { controls } = await run({ kind: 'routeControls', ...input, index }, signal)
    const rig = '/timeline/studioRig.js'
    const route = '/timeline/studioRouteMotion.js'
    const { studioRoot }: typeof import('../src/timeline/studioRig') = await import(rig)
    const {
      studioRouteMotion,
      studioRouteSteps,
    }: typeof import('../src/timeline/studioRouteMotion') = await import(route)
    const root = studioRoot(
      animation.objects.find((o) => o.key === index.key)!,
      ['position', 'rotation'],
    )
    const { childRoot } = studioRouteMotion(root, controls, studioRouteSteps(67, 1))
    const positions = [66n, 0n, 26n, 66n].map(
      (numerator) => childRoot.route({ numerator, denominator: 1n }).position,
    )
    const next = snapshot(file)
    const reopened = await run({ kind: 'open', source: next, name: file.name }, signal)
    let stale = ''
    try {
      await run(
        { kind: 'routeControls', source: next, inspection: reopened.asset.inspection, index },
        signal,
      )
    } catch (error) {
      stale = String(error)
    }
    return {
      stale,
      positions,
      active: controls.active,
      orient: controls.orient,
      points: controls.points.map((p) => [
        p.key,
        p.aid?.key,
        p.aid?.initialized,
        p.link,
        p.speed,
        p.range.offset - index.pointData.offset,
      ]),
    }
  }, Array.from(data))
  expect(result).toEqual({
    stale: expect.stringContaining('Source version'),
    positions: [
      [-2, 2, 3],
      [0, 0, 0],
      [
        expect.closeTo(-1.09327126, 5),
        expect.closeTo(1.09327126, 5),
        expect.closeTo(1.63990688, 5),
      ],
      [-2, 2, 3],
    ],
    active: true,
    orient: 2,
    points: [
      [101, 901, false, true, 0.25, 4],
      [102, 902, true, true, 1.25, 98],
    ],
  })
})

test('commits verified route revisions with history and saves shifted camera and Timeline fields', async ({
  page,
}) => {
  const raw = await routeScene('1.0.4.2')
  const file = await writeStudio(snapshot(new Blob([Uint8Array.from(raw)])), {
    plugin: {
      name: 'timeline',
      value: encode([0, { sceneInfo: new TextDecoder().decode(sampleTimeline()) }]),
    },
  })
  await openRuntime(page)
  const downloading = page.waitForEvent('download')
  const result = await page.evaluate(
    async (bytes) => {
      const { snapshot, Workspace, run, editStudioRoutes, saveCopy, changes } = window.runtime
      const signal = new AbortController().signal
      const source = snapshot(new File([Uint8Array.from(bytes)], 'Routes.png'))
      const { asset } = await run({ kind: 'open', source, name: 'Routes.png' }, signal)
      const { animation } = await run(
        { kind: 'sceneAnimation', source, inspection: asset.inspection },
        signal,
      )
      const workspace = new Workspace()
      workspace.add([asset])
      workspace.begin('camera/fov')
      workspace.move(29)
      workspace.finish()
      workspace.begin('track/0/key/1')
      workspace.move(0.875)
      workspace.finish()
      const route = animation.routeIndex.get(10)!
      const edit = [
        {
          route,
          name: 'Revised route',
          loop: true,
          points: [
            {
              index: 0,
              key: 101,
              speed: 5,
              connection: 1,
              aid: { key: 901, initialized: true, position: [1, 3, 7] },
            },
            { index: 1, key: 102, position: [3, 2, 1] },
          ],
        },
      ] as const
      const rev = workspace.revision
      const noop = await editStudioRoutes(workspace, [{ route, loop: false }], signal)
      const changed = await editStudioRoutes(workspace, edit, signal)
      const steps = workspace.revision - rev
      const next = workspace.selected!.asset
      const failure = (e: unknown) => String(e)
      const stale = await editStudioRoutes(workspace, edit, signal).then(() => '', failure)
      workspace.undo()
      const restored = workspace.selected!.asset === asset
      workspace.redo()
      const reapplied = workspace.selected!.asset === next
      const updated = await run(
        { kind: 'sceneAnimation', source: next.source, inspection: next.inspection },
        signal,
      )
      const pending = editStudioRoutes(
        workspace,
        [{ route: updated.animation.routeIndex.get(10)!, active: false }],
        signal,
      ).then(() => '', failure)
      workspace.duplicate()
      const conflict = await pending
      workspace.undo()
      return {
        noop,
        changed,
        steps,
        stale,
        restored,
        reapplied,
        conflict,
        writes: changes(workspace.selected!).length,
        saved: await saveCopy(workspace, signal),
      }
    },
    Array.from(new Uint8Array(await file.arrayBuffer())),
  )
  const download = await downloading
  expect(await download.failure()).toBeNull()
  const saved = await readFile(await download.path())
  expect(result).toEqual({
    noop: false,
    changed: true,
    steps: 1,
    stale: expect.stringContaining('Source version'),
    restored: true,
    reapplied: true,
    conflict: expect.stringContaining('Document changed'),
    writes: 2,
    saved: {
      name: 'Routes.copy.png',
      size: saved.length,
      difference: 'Size change ' + (saved.length - file.size) + ' B',
    },
  })
  const reopened = await page.evaluate(async (bytes) => {
    const { snapshot, run } = window.runtime
    const source = snapshot(new File([Uint8Array.from(bytes)], 'Reopened.png'))
    const signal = new AbortController().signal
    const { asset } = await run({ kind: 'open', source, name: 'Reopened.png' }, signal)
    const input = { source, inspection: asset.inspection }
    const { animation } = await run({ kind: 'sceneAnimation', ...input }, signal)
    const index = animation.routeIndex.get(10)!
    const { controls } = await run({ kind: 'routeControls', ...input, index }, signal)
    return {
      name: animation.objects[0]!.name,
      active: index.active,
      loop: index.loop,
      camera: asset.fields.find((f) => f.id === 'camera/fov')!.value,
      scale: animation.tracks[0]!.keys[1]!.value,
      speed: controls.points[0]!.speed,
      aid: controls.points[0]!.aid!.position,
      end: controls.points[1]!.position,
    }
  }, Array.from(saved))
  expect(reopened).toEqual({
    name: 'Revised route',
    active: true,
    loop: true,
    camera: 29,
    scale: 0.875,
    speed: 5,
    aid: [1, 3, 7],
    end: [3, 2, 1],
  })
})

test('reads item controls from the corresponding scene version in a worker', async ({ page }) => {
  await openRuntime(page)
  const data = sampleStudioWithFolders([], {
    group: 7,
    category: 4,
    number: 100,
    speed: 2,
    bones: ['Axle'],
  })
  const result = await page.evaluate(
    async (bytes) => {
      const { run, snapshot } = window.runtime
      const source = snapshot(new File([Uint8Array.from(bytes)], 'Clock.png'))
      const signal = new AbortController().signal
      const { asset } = await run({ kind: 'open', source, name: 'Clock.png' }, signal)
      const input = { source, inspection: asset.inspection }
      const { animation } = await run({ kind: 'sceneAnimation', ...input }, signal)
      const index = animation.itemControlIndex.get(12)!
      const { controls } = await run({ kind: 'itemControls', ...input, index }, signal)
      return [
        animation.itemIndex.get(12)!.speed,
        controls.normalizedTime,
        controls.enabled,
        controls.dynamic,
        controls.targets.get('Axle')?.rotation,
      ]
    },
    [...data],
  )
  expect(result).toEqual([2, 0.375, true, true, [0, 90, 0]])
})

test('reads actor controls on demand across the worker boundary without a Timeline plugin', async ({
  page,
}) => {
  await openRuntime(page)
  const state = await page.evaluate(
    async (data) => {
      const { run, snapshot } = window.runtime
      const source = snapshot(new File([Uint8Array.from(data)], 'Actor.png'))
      const signal = new AbortController().signal
      const { asset } = await run({ kind: 'open', source, name: 'Actor.png' }, signal)
      const input = { source, inspection: asset.inspection }
      const { animation } = await run({ kind: 'sceneAnimation', ...input }, signal)
      const index = animation.controlIndex.get(42)!
      const { controls } = await run({ kind: 'actorControls', ...input, index }, signal)
      const { controls: rig } = await run({ kind: 'actorRigControls', ...input, index }, signal)
      return {
        profile: [rig.key, rig.savedSex, rig.sex, rig.bones.size],
        tracks: animation.tracks.length,
        keys: [controls.bones.get(3)!.key, controls.targets.get(3)!.key, controls.gaze.key],
        hand: controls.targets.get(3)!.position,
        ik: controls.ik.active,
        fk: controls.fk.active,
      }
    },
    [...sampleControls(0)],
  )
  expect(state).toEqual({
    profile: [42, 0, 1, 2],
    tracks: 0,
    keys: [103, 203, 555],
    hand: [3, -0.25, 2],
    ik: [false, false, true, false, true],
    fk: [true, false, false, true, false, false, true],
  })
})

function scene() {
  const xml = Buffer.from(sampleTimeline())
    .toString()
    .replace(
      '</root>',
      '<interpolable owner="Timeline" id="cameraFOV">' +
        '<keyframe time="1" value="10"/><keyframe time="1.0000076" value="30"/></interpolable>' +
        '<interpolable owner="Timeline" id="guideObjectPos" objectIndex="0" guideObjectPath="">' +
        '<keyframe time="1" valueX="1" valueY="0" valueZ="2"/><keyframe time="1.0000076" valueX="3" valueY="2" valueZ="0"/></interpolable>' +
        '<interpolable owner="Timeline" id="guideObjectPos" objectIndex="9" guideObjectPath=""/></root>',
    )
  const constraints =
    '<constraints version="1.2.1">' +
    '<constraint enabled="true" uniqueLoadId="42" parentObjectIndex="0" parentPath="" childObjectIndex="2" childPath="" position="true" positionOffsetX="1" positionOffsetY="0" positionOffsetZ="-1" rotation="false" scale="false"/></constraints>'
  const payload = encode({
    timeline: [0, { sceneInfo: xml }],
    nodesConstraints: [0, { constraints }],
  })
  const header = Buffer.alloc(13)
  header.write('\x04KKEx')
  header.writeInt32LE(3, 5)
  header.writeInt32LE(payload.length, 9)
  return Buffer.concat([sampleStudioWithFolders([{ key: 20, name: 'Follow' }]), header, payload])
}

test('loads native motion in the worker and keeps subframe samples through history and cold reopen', async ({
  browser,
  baseURL,
}) => {
  let bytes = Array.from(scene())
  for (const reopen of [false, true]) {
    const page = await browser.newPage({ baseURL: baseURL! })
    await openRuntime(page)
    const state = await page.evaluate(
      async ({ bytes, reopen }) => {
        const { Workspace, run, changes, snapshot } = window.runtime
        const studio = '/timeline/studio.js',
          motion = '/timeline/motion.js',
          document = '/document/playback.js',
          time = '/timeline/time.js'
        const { studioMotion }: typeof import('../src/timeline/studio') = await import(studio)
        const rig = '/timeline/studioRig.js'
        const { mountStudioMotion, studioHierarchy }: typeof import('../src/timeline/studioRig') =
          await import(rig)
        const { createMotion }: typeof import('../src/timeline/motion') = await import(motion)
        const { documentPlayback }: typeof import('../src/document/playback') = await import(
          document
        )
        const { decimalTime }: typeof import('../src/timeline/time') = await import(time)
        const signal = new AbortController().signal
        const source = snapshot(new File([Uint8Array.from(bytes)], 'Shot.png'))
        const { asset } = await run({ kind: 'open', source, name: 'Shot.png' }, signal)
        const { animation } = await run(
          { kind: 'sceneAnimation', source, inspection: asset.inspection },
          signal,
        )
        const workspace = new Workspace()
        workspace.add([asset])
        const id = workspace.selected!.id
        const player = documentPlayback(workspace, id)
        const bound = studioMotion(animation.tracks, { ...animation, sceneId: id })
        const mounted = mountStudioMotion(
          bound,
          id,
          studioHierarchy(animation.objects, () => ['position']).mounts,
        )
        const program = createMotion(mounted)
        const position = mounted.channels.get('object/20')!.position
        player().seek(decimalTime('1.0000038'))
        const scales: number[] = []
        function sample() {
          const sample = program.sample(player().current)
          if (sample !== program.sample(player().current)) throw new Error('Unstable sample')
          scales.push(sample.frame.scale)
          if (sample.issues.length || mounted.constraintIssues.length)
            throw new Error('Unresolved constraint')
          return [
            ...mounted.tracks.map(({ target }) => sample.value(target)),
            sample.value(position),
            sample.writer(position)?.id,
          ]
        }
        const before = sample()
        if (!reopen) {
          workspace.begin('track/0/key/1')
          workspace.move(0)
          sample()
          workspace.cancel()
          sample()
          workspace.begin('track/0/key/1')
          workspace.move(0.25)
          workspace.finish()
          sample()
          workspace.undo()
          sample()
          workspace.redo()
          const { copy } = await run(
            { kind: 'copy', source, edits: changes(workspace.selected!) },
            signal,
          )
          bytes = Array.from(new Uint8Array(await copy.arrayBuffer()))
        }
        return {
          before,
          after: sample(),
          scales,
          bytes,
          issues: mounted.unbound.map((i) => i.id),
        }
      },
      { bytes, reopen },
    )
    expect(state.before).toEqual([20, [2, 1, 1], [3, 1, 0], 'nodesConstraints/42'])
    expect(state.after).toEqual(state.before)
    expect(state.scales).toEqual(reopen ? [0.625, 0.625] : [0.75, 0.5, 0.75, 0.625, 0.75, 0.625])
    expect(state.issues).toEqual(['track/3'])
    bytes = state.bytes
    await page.close()
  }
})
