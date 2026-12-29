import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'

test('depth, surface IDs and color follow a deformed triangle across camera and pose changes', async ({
  page,
}) => {
  test.setTimeout(90000)
  await openRuntime(page)
  for (const featureLevel of ['core', 'compatibility'] as const) {
    const data = await page.evaluate(async (featureLevel) => {
      const viewportUrl = '/gpu/viewport.js'
      const cameraUrl = '/scene/camera.js'
      const { createViewport }: typeof import('../src/gpu/viewport') = await import(viewportUrl)
      const { project }: typeof import('../src/scene/camera') = await import(cameraUrl)
      const adapter = await navigator.gpu?.requestAdapter({ featureLevel })
      if (!adapter)
        return { available: false as const, reason: navigator.gpu ? 'No adapter' : 'No WebGPU' }
      const device = await adapter.requestDevice()
      const errors: string[] = []
      device.addEventListener('uncapturederror', (event) => errors.push(event.error.message))
      const owner = new AbortController()
      const world = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
      const lease = { device, signal: owner.signal, generation: 1 }
      const mesh = (positions: number[], indices: Uint16Array | Uint32Array) => {
        const count = positions.length / 3
        return {
          positions: new Float32Array(positions),
          normals: Float32Array.from(positions, (_, i) => (i % 3 === 2 ? -1 : 0)),
          weights: Float32Array.from({ length: count * 4 }, (_, i) => (i % 4 === 0 ? 1 : 0)),
          joints: new Int32Array(count * 4),
          inverseBind: world,
          indices,
          submeshes: Array.from({ length: indices.length / 3 }, (_, i) => ({
            firstIndex: i * 3,
            indexCount: 3,
          })),
        }
      }
      const front = mesh([-0.5, -0.5, -1, 0.5, -0.5, -1, 0, 0.5, -1], Uint16Array.of(0, 1, 2))
      const rear = mesh(
        [-0.75, -0.75, 1, 0.75, -0.75, 1, 0.75, 0.75, 1, -0.75, 0.75, 1],
        Uint32Array.of(0, 1, 2, 0, 2, 3),
      )
      try {
        const viewport = await createViewport(lease, 'rgba8unorm', [front, rear])
        const frame = { revision: 1, world }
        viewport.update([frame, frame])
        const bounds = await viewport.bounds()
        const texture = device.createTexture({
          format: 'rgba8unorm',
          size: [64, 64],
          usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT,
        })
        const camera = { target: [0, 0, 0] as const, extent: 1, depth: 4, yaw: 0, pitch: 0 }
        const view = project(camera, 64, 64)
        const draw = (solo: number | null = null) =>
          viewport.draw(texture.createView(), view, { mode: 'normals', selected: 0, solo })
        draw()
        const hit = await viewport.pick(32, 32)
        const outside = await viewport.pick(1, 1)
        const left = await viewport.pick(13, 16)
        const right = await viewport.pick(50, 49)
        const pixels = device.createBuffer({
          size: 4,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        })
        const cmd = device.createCommandEncoder()
        cmd.copyTextureToBuffer({ texture, origin: [32, 32] }, { buffer: pixels }, [1, 1])
        device.queue.submit([cmd.finish()])
        await pixels.mapAsync(GPUMapMode.READ)
        const color = [...new Uint8Array(pixels.getMappedRange())]
        pixels.destroy()
        const stale = viewport.pick(32, 32).then(
          () => false,
          (e) => e.name === 'AbortError',
        )
        draw(1)
        const behind = await viewport.pick(32, 32)
        const offset = world.slice()
        offset[12] = 0.5
        viewport.update([{ revision: 2, world: offset }, frame])
        draw()
        const moved = await viewport.pick(48, 32)
        const cleared = await viewport.pick(32, 32)
        const reversed = project({ ...camera, yaw: Math.PI }, 64, 64)
        viewport.draw(texture.createView(), reversed, { mode: 'sections', selected: 1, solo: null })
        const back = await viewport.pick(16, 32)
        const pose = await viewport.bounds()
        const failures: string[] = []
        for (const action of [
          () =>
            viewport.update([
              { revision: 3, world },
              { revision: 2, world: new Float32Array() },
            ]),
          () => draw(),
          () => viewport.pick(32, 32),
        ]) {
          try {
            await action()
          } catch (error) {
            failures.push(String(error))
          }
        }
        viewport.update([
          { revision: 3, world },
          { revision: 2, world },
        ])
        draw()
        const recovered = await viewport.pick(32, 32)
        const aligned = world.slice()
        aligned[14] = -2
        viewport.update([
          { revision: 3, world },
          { revision: 3, world: aligned },
        ])
        draw()
        const tie = await viewport.pick(32, 32)
        owner.abort()
        const stopped = await viewport.pick(32, 32).then(
          () => false,
          (e) => e.name === 'AbortError',
        )
        texture.destroy()
        return {
          available: true as const,
          errors,
          bounds,
          pose,
          hit,
          outside,
          left,
          right,
          color,
          behind,
          moved,
          cleared,
          back,
          failures,
          recovered,
          tie,
          stale: await stale,
          stopped,
        }
      } finally {
        owner.abort()
        device.destroy()
      }
    }, featureLevel)
    if (test.info().project.name === 'webgpu')
      expect(data.available, 'Required WebGPU adapter').toBe(true)
    if (!data.available) {
      expect(['No adapter', 'No WebGPU']).toContain(data.reason)
      test.info().annotations.push({ type: featureLevel, description: data.reason })
      continue
    }
    expect(data.errors).toEqual([])
    expect(data.bounds).toEqual([
      { min: [-0.5, -0.5, -1], max: [0.5, 0.5, -1] },
      { min: [-0.75, -0.75, 1], max: [0.75, 0.75, 1] },
    ])
    expect(data.pose[0]).toEqual({ min: [0, -0.5, -1], max: [1, 0.5, -1] })
    expect(data.hit).toMatchObject({
      objectId: 1,
      depth: 0.25,
      position: [1 / 64, -1 / 64, -1],
      surface: { part: 0, section: 0 },
    })
    expect(data.left?.surface).toMatchObject({ part: 1, section: 1, id: 3 })
    expect(data.right?.surface).toMatchObject({ part: 1, section: 0, id: 2 })
    expect(data.outside).toBeNull()
    expect(data.color).toEqual([128, 128, 0, 255])
    expect(data.behind).toMatchObject({ objectId: 2, depth: 0.75 })
    expect(data.moved?.objectId).toBe(1)
    expect(data.cleared).toMatchObject({ objectId: 2, depth: 0.75 })
    expect(data.back).toMatchObject({ objectId: 2, depth: 0.25 })
    expect(data.failures).toEqual([
      expect.stringContaining('Missing world matrix'),
      expect.stringContaining('No complete pose'),
      expect.stringContaining('Draw the current pose'),
    ])
    expect(data.recovered).toEqual(data.hit)
    expect(data.tie).toMatchObject({
      objectId: 2,
      depth: 0.25,
      hit: { triangle: 0, depth: 0.25, position: [1 / 64, -1 / 64, -1] },
    })
    expect(data.hit?.hit?.position).toEqual(data.hit?.position)
    expect(data.hit?.hit?.barycentric.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10)
    expect(data.stale).toBe(true)
    expect(data.stopped).toBe(true)
  }
})
