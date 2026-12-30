import { test, expect } from '@playwright/test'
import { encode } from '@msgpack/msgpack'
import { sampleTimeline } from '../tests/fixtures/timeline'
import { sampleStudio } from '../tests/fixtures/studio'
import { openRuntime } from './browser'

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
  const payload = encode({ timeline: [0, { sceneInfo: xml }] })
  const header = Buffer.alloc(13)
  header.write('\x04KKEx')
  header.writeInt32LE(3, 5)
  header.writeInt32LE(payload.length, 9)
  return Buffer.concat([sampleStudio(), header, payload])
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
        const program = createMotion(bound)
        player().seek(decimalTime('1.0000038'))
        const scales: number[] = []
        function sample() {
          const sample = program.sample(player().current)
          if (sample !== program.sample(player().current)) throw new Error('Unstable sample')
          scales.push(sample.frame.scale)
          return bound.tracks.map(({ target }) => sample.value(target))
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
          issues: bound.issues.map((i) => i.track.id),
        }
      },
      { bytes, reopen },
    )
    expect(state.before).toEqual([20, [2, 1, 1]])
    expect(state.after).toEqual(state.before)
    expect(state.scales).toEqual(reopen ? [0.625, 0.625] : [0.75, 0.5, 0.75, 0.625, 0.75, 0.625])
    expect(state.issues).toEqual(['track/3'])
    bytes = state.bytes
    await page.close()
  }
})
