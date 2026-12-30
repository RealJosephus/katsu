import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'
import { fin } from '../tests/formats/pmx/fin'

test('presents the same animated surface to two cameras before and after device loss', async ({
  page,
}) => {
  test.setTimeout(90000)
  await openRuntime(page)
  const data = await page.evaluate(
    async (bytes) => {
      const viewportUrl = '/gpu/viewport.js',
        cameraUrl = '/scene/camera.js',
        instancesUrl = '/scene/instances.js',
        pmxUrl = '/scene/pmx.js'
      const playbackUrl = '/timeline/playback.js',
        motionUrl = '/timeline/motion.js',
        propertyUrl = '/timeline/property.js',
        timeUrl = '/timeline/time.js'
      const { createViewport }: typeof import('../src/gpu/viewport') = await import(viewportUrl)
      const { project }: typeof import('../src/scene/camera') = await import(cameraUrl)
      const { createInstances }: typeof import('../src/scene/instances') = await import(
        instancesUrl
      )
      const { readPmxScene }: typeof import('../src/scene/pmx') = await import(pmxUrl)
      const { createPlayback }: typeof import('../src/timeline/playback') = await import(
        playbackUrl
      )
      const { createMotion }: typeof import('../src/timeline/motion') = await import(motionUrl)
      const { propertySampler }: typeof import('../src/timeline/property') = await import(
        propertyUrl
      )
      const { frameTime }: typeof import('../src/timeline/time') = await import(timeUrl)
      const player = createPlayback()
      const store = createInstances()
      const scene = readPmxScene(new Uint8Array(bytes))
      const actor = store.add('actor', { token: 'Fin', size: bytes.length, version: '1' }, scene)
      const layout = store.layout([{ instance: actor, part: 0 }])
      let count = 0
      const position = propertySampler([
        { id: 'near', time: frameTime(0n, 30), value: [0, 0, -1] },
        { id: 'far', time: frameTime(2n, 30), value: [0, 0, 1] },
      ])
      const motion = createMotion({
        tracks: [
          {
            id: 'movement',
            target: 'root',
            stage: 'target',
            owner: 'take',
            group: 'body',
            priority: 0,
            sample: (time) => {
              count++
              return position(time)
            },
          },
        ],
      })
      store.setAnimation({
        current: () => player.current,
        motion,
        bindings: [{ instance: actor, routes: [{ kind: 'position', node: 1n, target: 'root' }] }],
      })
      const errors: string[] = []
      const hits: number[][] = []
      for (const [index, featureLevel] of (['core', 'compatibility'] as const).entries()) {
        const adapter = await navigator.gpu?.requestAdapter({ featureLevel })
        if (!adapter) return null
        const device = await adapter.requestDevice()
        device.addEventListener('uncapturederror', (event) => errors.push(event.error.message))
        const owner = new AbortController()
        try {
          const format = 'rgba8unorm'
          const output = device.createTexture({
            size: [64, 64],
            format,
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
          })
          const view = await createViewport(
            { device, signal: owner.signal, generation: index + 1 },
            format,
            layout.sources,
            layout.surfaceIds,
          )
          try {
            for (const frame of index ? [2, 0] : [0, 1, 2]) {
              player.seekFrame(BigInt(frame), 30)
              for (const offset of [0, 0.5]) {
                const sample = layout.sample()
                const camera = project(
                  { target: [offset, 0, offset], extent: 1, depth: 4, yaw: 0, pitch: 0 },
                  64,
                  64,
                )
                view.update(sample.frames)
                view.draw(output.createView(), camera, {
                  mode: 'sections',
                  selected: 0,
                  solo: null,
                })
                const hit = await view.pick(40 - offset * 32, 32)
                if (!hit?.hit || sample.resolve(hit.objectId)?.instance !== actor)
                  throw new Error('Missing actor')
                hits.push([
                  frame,
                  offset,
                  hit.objectId,
                  hit.depth,
                  hit.hit.position[2],
                  sample.frames[0]!.revision,
                  count,
                ])
              }
            }
          } finally {
            view.destroy()
            output.destroy()
          }
        } finally {
          owner.abort()
          device.destroy()
          await device.lost
        }
      }
      return { hits, errors }
    },
    [...fin().bytes],
  )
  if (test.info().project.name === 'webgpu') expect(data, 'Required WebGPU adapter').not.toBeNull()
  if (!data) {
    test.info().annotations.push({ type: 'WebGPU', description: 'No compatible adapter' })
    return
  }
  expect(data.errors).toEqual([])
  expect(data.hits).toEqual(
    [0, 1, 2, 2, 0].flatMap((frame, i) =>
      [0, 0.5].map((offset) => {
        const z = frame - 1
        const revision = [1, 2, 3, 3, 4][i]
        return [frame, offset, 2, 0.5 + (z - offset) / 4, z, revision, revision]
      }),
    ),
  )
})
