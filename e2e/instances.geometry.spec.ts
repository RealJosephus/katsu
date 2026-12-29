import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'
import { fin } from '../tests/formats/pmx/fin'

test('keeps instance picks across draw order and rebinds source ranges without reusing IDs', async ({
  page,
}) => {
  test.setTimeout(90000)
  await openRuntime(page)
  for (const featureLevel of ['core', 'compatibility'] as const) {
    const data = await page.evaluate(
      async ({ level, bytes, legacy }) => {
        const viewportUrl = '/gpu/viewport.js'
        const cameraUrl = '/scene/camera.js'
        const instancesUrl = '/scene/instances.js'
        const pmxUrl = '/scene/pmx.js'
        const { createViewport }: typeof import('../src/gpu/viewport') = await import(viewportUrl)
        const { project }: typeof import('../src/scene/camera') = await import(cameraUrl)
        const { createInstances }: typeof import('../src/scene/instances') = await import(
          instancesUrl
        )
        const { readPmxScene }: typeof import('../src/scene/pmx') = await import(pmxUrl)
        const adapter = await navigator.gpu?.requestAdapter({ featureLevel: level })
        if (!adapter) return null
        const device = await adapter.requestDevice()
        const errors: string[] = []
        device.addEventListener('uncapturederror', (event) => errors.push(event.error.message))
        const owner = new AbortController()
        const lease = { device, signal: owner.signal, generation: 1 }
        try {
          const store = createInstances()
          const scene = readPmxScene(new Uint8Array(bytes))
          const source = { token: 'Fin', size: bytes.length, version: '1' }
          const a = store.add('A', source, scene)
          const b = store.add('B', source, scene)
          const move = (z: number) =>
            store.place(a, Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, z, 1))
          const format = 'rgba8unorm'
          const target = device.createTexture({
            size: [64, 64],
            format,
            usage: GPUTextureUsage.RENDER_ATTACHMENT,
          })
          const camera = project(
            { target: [0, 0, 0], extent: 1, depth: 4, yaw: 0, pitch: 0 },
            64,
            64,
          )
          const readings: [number, string, number, number, number][] = []
          async function render(order: Parameters<typeof store.layout>[0], shift = false) {
            const layout = store.layout(order)
            const view = await createViewport(lease, format, layout.sources, layout.surfaceIds)
            try {
              for (let step = 0; step < (shift ? 2 : 1); step++) {
                if (step) move(1)
                const sample = layout.sample()
                view.update(sample.frames)
                view.draw(target.createView(), camera, {
                  mode: 'sections',
                  selected: 0,
                  solo: null,
                })
                const hit = await view.pick(40, 32)
                if (!hit?.hit) throw new Error('Missing geometric pick')
                const range = sample.resolve(hit.objectId)!
                readings.push([
                  hit.objectId,
                  range.instance.id,
                  range.section,
                  hit.depth,
                  hit.hit.position[2],
                ])
              }
            } finally {
              view.destroy()
            }
          }
          const left = { instance: a, part: 0 }
          const right = { instance: b, part: 0, sections: [1, 0] }
          move(-1)
          await render([left, right])
          await render([right, left], true)
          await render([left])
          const c = store.replace(
            b,
            { ...source, size: legacy.length, version: '2' },
            readPmxScene(new Uint8Array(legacy)),
          )
          await render([{ instance: c, part: 0, sections: [1] }, left])
          const rejected = []
          for (const ids of [[0, 2], [5, 5], [1], [1, 2, 3], [1, 2 ** 32], [0.5, 2]]) {
            try {
              const invalid = await createViewport(lease, format, [scene.parts[0].mesh], ids)
              invalid.destroy()
            } catch (e) {
              rejected.push(String(e))
            }
          }
          target.destroy()
          return { readings, errors, rejected }
        } finally {
          owner.abort()
          device.destroy()
        }
      },
      { level: featureLevel, bytes: [...fin().bytes], legacy: [...fin({ legacy: true }).bytes] },
    )
    if (test.info().project.name === 'webgpu')
      expect(data, 'Required WebGPU adapter').not.toBeNull()
    if (!data) {
      test.info().annotations.push({ type: featureLevel, description: 'No WebGPU adapter' })
      continue
    }
    expect(data.errors).toEqual([])
    expect(data.readings).toEqual([
      [2, 'A', 1, 0.25, -1],
      [2, 'A', 1, 0.25, -1],
      [4, 'B', 1, 0.5, 0],
      [2, 'A', 1, 0.75, 1],
      [6, 'B', 1, 0.5, 0],
    ])
    expect(data.rejected).toHaveLength(6)
    for (const message of data.rejected) expect(message).toContain('surface ID')
  }
})
