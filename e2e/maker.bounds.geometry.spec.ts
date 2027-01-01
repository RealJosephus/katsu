import { expect, test } from '@playwright/test'
import type { MakerMesh } from '../src/gpu/maker'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test(
    'applies wardrobe bounds to the camera and highlights independently of shadows on ' + level,
    async ({ page }) => {
      await openRuntime(page)
      const result = await page.evaluate(async (level) => {
        const adapter = await navigator.gpu?.requestAdapter({ featureLevel: level })
        if (!adapter) return null
        const device = await adapter.requestDevice()
        device.pushErrorScope('validation')
        try {
          const path = '/gpu/maker.js'
          const { createMakerRenderer }: typeof import('../src/gpu/maker') = await import(path)
          const id = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
          const clip = Float32Array.of(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, -1, -1, 0, 1)
          // Keep the triangle under the sample while moving its assigned bounds.
          // Two separate source hierarchies deliberately reuse the same PathID.
          function garment(root: number | bigint, blue: boolean): MakerMesh {
            return {
              name: 'cloth',
              highlight: true,
              culling: { root, updateWhenOffscreen: false, joints: null },
              positions: Float32Array.of(0, 0, 0.25, 0, 2, 0.25, 2, 0, 0.25),
              normals: Float32Array.of(0, 0, -1, 0, 0, -1, 0, 0, -1),
              uv: Float32Array.of(0, 0, 0, 2, 2, 0),
              bones: [0],
              inverseBind: id,
              joints: new Int32Array(12),
              weights: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
              surfaces: [
                {
                  queue: 2450,
                  indices: Uint32Array.of(0, 1, 2),
                  scaleOffset: [1, 1, 0, 0],
                  tint: blue ? [0, 0, 1, 1] : [0, 1, 0, 1],
                  clothingCoverage: { kind: 'garment', castShadows: true, channels: [1, 1] },
                },
              ],
            }
          }
          const renderer = await createMakerRenderer(device, 'rgba8unorm', [
            garment(1, true),
            garment(1n, false),
            garment(1n, true),
          ])
          const usage = GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT
          const target = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage })
          const depth = device.createTexture({ size: [1, 1], format: 'depth32float', usage })
          const read = device.createBuffer({
            size: 512,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          })
          const matrix = (x: number) => Float64Array.from(id).with(12, x)
          async function draw(root: number, a: number, b: number, highlight = false, hide = false) {
            const world = [matrix(0), matrix(root)]
            const hidden = hide ? new Set([0, 1, 2]) : undefined
            const sourceTransforms = new Map([
              [1, new Map([[1n, matrix(a)]])],
              [2, new Map([[1n, matrix(b)]])],
            ])
            renderer.draw(
              target,
              clip,
              world,
              highlight ? { targets: [0], color: [1, 0, 0, 1] } : undefined,
              undefined,
              hidden,
              undefined,
              undefined,
              undefined,
              { position: [0, 0, 1], sourceTransforms },
            )
            renderer.drawShadows(
              {
                depth,
                loadOp: 'clear',
                views: [{ clip, rect: [0, 0, 1, 1], bias: 0, nearClamp: 0 }],
              },
              world,
              undefined,
              hidden,
            )
            const encoder = device.createCommandEncoder()
            encoder.copyTextureToBuffer({ texture: target }, { buffer: read }, [1, 1])
            encoder.copyTextureToBuffer(
              { texture: depth, aspect: 'depth-only' },
              { buffer: read, offset: 256 },
              [1, 1],
            )
            device.queue.submit([encoder.finish()])
            await read.mapAsync(GPUMapMode.READ)
            const data = read.getMappedRange()
            const pixel = [...new Uint8Array(data, 0, 4), new Float32Array(data, 256, 1)[0]]
            read.unmap()
            return pixel
          }
          const frames = [
            await draw(0, 3, 3),
            await draw(2, 3, 3, true),
            await draw(3, 3, 3, true),
            await draw(3, 0, 3, true),
            await draw(3, 3, 0),
            await draw(0, 0, 0, true, true),
            await draw(0, 3, 3),
          ]
          renderer.destroy()
          return { frames, validation: (await device.popErrorScope())?.message }
        } finally {
          device.destroy()
        }
      }, level)
      if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
      test.skip(!result, 'No WebGPU adapter on this host')
      if (!result) return
      expect(result.validation).toBeUndefined()
      // The caster adds one depth32float unit at 2^-2 on a flat triangle.
      const shadow = 0.25 + 2 ** -25
      expect(result.frames).toEqual([
        [0, 0, 255, 255, shadow],
        [255, 0, 255, 255, shadow],
        [0, 0, 0, 0, shadow],
        [255, 255, 0, 255, shadow],
        [0, 0, 255, 255, shadow],
        [0, 0, 0, 0, 1],
        [0, 0, 255, 255, shadow],
      ])
    },
  )
}
