import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'
import type { MakerSurface } from '../src/gpu/maker'

for (const level of ['core', 'compatibility'] as const) {
  test(
    'renders paired sclera, both upper eyeline slots and transparent nose lines on ' + level,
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
          const identity = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
          const indices = Uint32Array.of(0, 1, 2)
          const white = [1, 1, 1, 1] as const
          const base = { queue: 3000, tint: white, indices, scaleOffset: [1, 1, 0, 0] } as const
          function pane(z: number, ...surfaces: MakerSurface[]) {
            return {
              name: 'plane',
              bones: [0],
              positions: Float32Array.of(-1, -1, z, -1, 3, z, 3, -1, z),
              normals: Float32Array.of(0, 0, -1, 0, 0, -1, 0, 0, -1),
              uv: Float32Array.of(0, 0, 0, 2, 2, 0),
              weights: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
              joints: new Int32Array(12),
              inverseBind: identity,
              surfaces,
            }
          }
          const image = (...bytes: number[]) => ({
            width: 2,
            height: 2,
            srgb: false,
            repeat: false,
            format: 'rgba8' as const,
            pixels: Uint8Array.from(bytes),
          })
          const nose = {
            ...base,
            layer: 'nose',
            tint: [1, 0, 0, 0.5],
            albedo: image(0, 0, 255, 255, 255, 255, 0, 255, 255, 0, 255, 128, 0, 0, 0, 0),
          } as const
          const caster = {
            ...base,
            layer: 'brow',
            castEyeShadows: true,
            tint: [0, 0, 0, 0],
            albedo: {
              ...image(0, 0, 0, 0, 0, 0, 0, 127, 0, 0, 0, 128, 0, 0, 0, 255),
              width: 4,
              height: 1,
            },
          } as const
          const mask = (red: number) => ({
            ...image(
              ...Array(4)
                .fill([red, 255 - red, 255, 0])
                .flat(),
            ),
            srgb: true,
          })
          const source = {
            kind: 'sclera',
            main: mask(255),
            primary: [1, 0, 0, 0],
            secondary: [0, 1, 0, 0],
          } as const
          const eye = {
            ...base,
            layer: 'sclera',
            queue: 2901,
            sclera: { base: source, quality: 'enabled' },
          } as const
          const parts = [
            pane(
              0.5,
              {
                ...base,
                layer: 'eyeline',
                queue: 2903,
                albedo: image(255, 0, 0, 255, 0, 0, 0, 0, 255, 0, 0, 255, 0, 0, 0, 0),
              },
              {
                ...base,
                layer: 'eyelineShadow',
                queue: 2902,
                albedo: image(0, 255, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0),
              },
            ),
            pane(0.5, nose),
            pane(0.7, { ...base, queue: 2850, tint: [0, 0, 1, 1] }),
            pane(0.6, { ...base, queue: 3100, tint: [0, 1, 0, 1] }),
            pane(0.4, { ...base, queue: 2750, tint: [0, 0, 1, 1] }),
            pane(0.5, { ...nose, indices: Uint32Array.of(0, 2, 1) }),
            pane(0.5, { ...base, layer: 'nose' }),
            pane(0.5, caster),
            pane(0.5, { ...caster, layer: 'sclera', scaleOffset: [-1, 1, 1, 0] }),
            pane(0.5, { ...caster, indices: Uint32Array.of(0, 2, 1) }),
            pane(0.5, { ...caster, castEyeShadows: false }),
            pane(
              0.5,
              { ...caster, layer: 'eyeline' },
              { ...caster, layer: 'eyelineShadow', scaleOffset: [-1, 1, 1, 0] },
            ),
            pane(0.5, { ...eye, castEyeShadows: true }),
            pane(0.5, { ...eye, castEyeShadows: false }),
            pane(0.5, { ...nose, castSolidShadows: true }),
            pane(0.5, {
              ...base,
              layer: 'nose',
              castSolidShadows: true,
              indices: Uint32Array.of(0, 2, 1),
            }),
            pane(0.5, { ...nose, castSolidShadows: false }),
          ]
          const renderer = await createMakerRenderer(device, 'rgba8unorm', parts)
          const target = device.createTexture({
            size: [2, 2],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
          })
          const staging = device.createBuffer({
            size: 512,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          })
          const world = [Float64Array.from(identity)]
          const depth = device.createTexture({
            size: [4, 1],
            format: 'depth32float',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
          })
          async function shadows(visible: number) {
            const hidden = new Set(parts.keys())
            hidden.delete(visible)
            renderer.drawShadows(
              {
                depth,
                loadOp: 'clear',
                views: [{ clip: identity, rect: [0, 0, 4, 1], bias: 0, nearClamp: 0 }],
              },
              world,
              undefined,
              hidden,
            )
            const enc = device.createCommandEncoder()
            enc.copyTextureToBuffer(
              { texture: depth, aspect: 'depth-only' },
              { buffer: staging },
              [4, 1],
            )
            device.queue.submit([enc.finish()])
            await staging.mapAsync(GPUMapMode.READ)
            const row = [...new Float32Array(staging.getMappedRange(), 0, 4)].map((z) => z < 1)
            staging.unmap()
            return row
          }
          const coverage = []
          for (const slot of [7, 8, 9, 10, 11, -1]) coverage.push(await shadows(slot))
          coverage.push(await shadows(12), await shadows(13))
          coverage.push(await shadows(14), await shadows(15), await shadows(16))
          async function draw(eyes: boolean, ...visible: number[]) {
            const hidden = new Set(parts.keys())
            for (const i of visible) hidden.delete(i)
            renderer.draw(target, identity, world, undefined, undefined, hidden, undefined, {
              eyes,
              brows: false,
              pattern: 0,
              special: false,
              switches: 0,
            })
            const enc = device.createCommandEncoder()
            enc.copyTextureToBuffer(
              { texture: target },
              { buffer: staging, bytesPerRow: 256 },
              [2, 2],
            )
            device.queue.submit([enc.finish()])
            await staging.mapAsync(GPUMapMode.READ)
            const data = new Uint8Array(staging.getMappedRange())
            const frame = [0, 4, 256, 260].map((i) => [...data.slice(i, i + 4)])
            staging.unmap()
            return frame
          }
          const frames = [
            await draw(false, 0),
            await draw(true, 0),
            await draw(true, 0, 2),
            await draw(false, 1),
            await draw(false, 1, 2),
            await draw(false, 1, 3),
            await draw(false, 1, 4),
            await draw(false, 5),
            await draw(false, 6),
            await draw(false, 2, 6),
            await draw(false, 3, 6),
          ]
          renderer.updateEyelineShadow(0, [1, 0, 1, 1])
          frames.push(await draw(false, 0))
          renderer.updateEyelineShadow(0, white)
          frames.push(await draw(false, 0))
          const pair = [await draw(false, 12), await draw(false, 13)]
          renderer.updateSclera(13, { ...source, main: mask(0) })
          pair.push(await draw(false, 12), await draw(false, 13))
          const errors = []
          for (const update of [
            () => renderer.updateSclera(12, { ...source, primary: [NaN, 0, 0, 1] }),
            () => renderer.updateSclera(13, { ...source, main: { ...source.main, srgb: false } }),
            () => renderer.updateSclera(8, source),
          ]) {
            try {
              update()
            } catch (e) {
              errors.push(String(e))
            }
          }
          pair.push(await draw(false, 12))
          renderer.updateSclera(12, source)
          pair.push(await draw(false, 13))
          renderer.destroy()
          // A green mask adds one to the red tint. Check values on both
          // sides of unity after the display transfer and half-float store.
          const halfRenderer = await createMakerRenderer(device, 'rgba16float', [
            pane(0.5, {
              ...nose,
              tint: [0.75, 0.25, 0.5, 1],
              albedo: image(0, 255, 0, 255, 0, 0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 255),
            }),
          ])
          const half = device.createTexture({
            size: [2, 2],
            format: 'rgba16float',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
          })
          halfRenderer.draw(half, identity, world)
          const encoder = device.createCommandEncoder()
          encoder.copyTextureToBuffer({ texture: half }, { buffer: staging }, [2, 1])
          device.queue.submit([encoder.finish()])
          await staging.mapAsync(GPUMapMode.READ)
          const encoded = [...new Uint16Array(staging.getMappedRange(), 0, 8)]
          staging.unmap()
          halfRenderer.destroy()
          return {
            frames,
            pair,
            errors,
            encoded,
            coverage,
            error: (await device.popErrorScope())?.message,
          }
        } finally {
          device.destroy()
        }
      }, level)
      if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
      test.skip(!result, 'No WebGPU adapter on this host')
      if (!result) return
      expect(result.error).toBeUndefined()
      expect(result.coverage).toEqual([
        [false, false, true, true],
        [true, true, false, false],
        Array(4).fill(false),
        Array(4).fill(false),
        Array(4).fill(true),
        Array(4).fill(false),
        Array(4).fill(true),
        Array(4).fill(false),
        Array(4).fill(true),
        Array(4).fill(true),
        Array(4).fill(false),
      ])
      expect(result.encoded).toEqual([
        0x3d1c, 0x3c69, 0x3cc7, 0x3c00, 0x3b0c, 0x384c, 0x39e2, 0x3c00,
      ])
      const red = [255, 0, 0, 255],
        green = [0, 255, 0, 255],
        blue = [0, 0, 255, 255],
        clear = [0, 0, 0, 0]
      expect(result.errors).toEqual([
        expect.stringContaining('sclera colors'),
        expect.stringContaining('sclera inputs'),
        expect.stringContaining('Missing Maker sclera'),
      ])
      expect(result.pair).toEqual(
        [red, red, green, green, green, red].map((color) => Array(4).fill(color)),
      )
      expect(result.frames).toEqual([
        [red, clear, red, green],
        [red, clear, green, green],
        [blue, blue, green, green],
        [[0, 0, 0, 16], clear, [188, 0, 0, 64], [188, 188, 188, 64]],
        [[0, 0, 224, 207], blue, [188, 0, 188, 191], [188, 188, 255, 191]],
        Array(4).fill(green),
        Array(4).fill(blue),
        Array(4).fill(clear),
        Array(4).fill(clear),
        Array(4).fill(blue),
        Array(4).fill(green),
        [red, clear, red, [0, 0, 0, 255]],
        [red, clear, red, green],
      ])
    },
  )
}
