import { expect, test } from '@playwright/test'
import type { MakerMesh, MakerSkinCoverage } from '../src/gpu/maker'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test(
    'uses the same independent skin mask channels in color and depth on ' + level,
    async ({ page }) => {
      await openRuntime(page)
      const result = await page.evaluate(async (level) => {
        const adapter = await navigator.gpu?.requestAdapter({ featureLevel: level })
        if (!adapter) return null
        const d = await adapter.requestDevice()
        d.pushErrorScope('validation')
        try {
          const path = '/gpu/maker.js'
          const { createMakerRenderer }: typeof import('../src/gpu/maker') = await import(path)
          const clip = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
          const world = [Float64Array.from(clip)]
          const unit = [1, 1, 0, 0] as const
          const image = {
            width: 2,
            height: 2,
            repeat: false,
            srgb: false,
            format: 'rgba8' as const,
            pixels: Uint8Array.of(
              127,
              127,
              255,
              255,
              128,
              127,
              0,
              0,
              127,
              128,
              255,
              0,
              128,
              128,
              0,
              0,
            ),
          }
          // Albedo alpha is zero throughout. Only the mask can cut the surface.
          const albedo = { ...image, width: 1, height: 1, pixels: Uint8Array.of(64, 128, 255, 0) }
          function mesh(
            channels: MakerSkinCoverage['channels'],
            flip = false,
            castShadows = true,
            masked = true,
            srgb = false,
          ): MakerMesh {
            return {
              name: 'skin',
              positions: Float32Array.of(-1, 1, 0.25, -1, -3, 0.25, 3, 1, 0.25),
              normals: Float32Array.of(0, 0, -1, 0, 0, -1, 0, 0, -1),
              uv: Float32Array.of(0, 0, 0, 2, 2, 0),
              bones: [0],
              inverseBind: clip,
              joints: new Int32Array(12),
              weights: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
              surfaces: [
                {
                  queue: 2350,
                  indices: flip ? Uint32Array.of(0, 2, 1) : Uint32Array.of(0, 1, 2),
                  scaleOffset: unit,
                  tint: [1, 1, 1, 1],
                  albedo,
                  skinCoverage: {
                    channels,
                    castShadows,
                    ...(masked && {
                      mask: {
                        image: srgb
                          ? {
                              ...image,
                              srgb: true,
                              pixels: Uint8Array.from(
                                [128, 187, 188, 255].flatMap((v) => [v, v, v, 255]),
                              ),
                            }
                          : image,
                        colorSpace: srgb ? ('srgb' as const) : ('linear' as const),
                        scaleOffset: flip ? ([-1, 1, 1, 0] as const) : unit,
                        maxAnisotropy: 1,
                      },
                    }),
                  },
                },
              ],
            }
          }
          const meshes = [
            mesh([1, 1]),
            mesh([0, 1]),
            mesh([1, 0]),
            mesh([0, 0]),
            mesh([0.5, 1]),
            mesh([0.501, 1]),
            mesh([1, 0.5]),
            mesh([1, 0.501]),
            mesh([1, 1], true),
            mesh([1, 1], false, false),
            mesh([1, 1], false, true, false),
            mesh([1, 1], false, true, true, true),
          ]
          const renderer = await createMakerRenderer(d, 'rgba8unorm', meshes)
          const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC
          const depth = d.createTexture({ size: [2, 2], format: 'depth32float', usage })
          const target = d.createTexture({ size: [2, 2], format: 'rgba8unorm', usage })
          const buffer = d.createBuffer({
            size: 1024,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          })
          const frames = []
          const transitions = [
            [0, 1],
            [0, 0],
            [1, 0],
            [1, 1],
          ] as const
          for (const slot of [...meshes.keys(), ...transitions.map(() => 0)]) {
            const next = transitions[frames.length - meshes.length]
            if (next) renderer.updateCoverage(slot, next)
            const hidden = new Set(meshes.keys())
            hidden.delete(slot)
            renderer.drawShadows(
              {
                depth,
                loadOp: 'clear',
                views: [{ clip, rect: [0, 0, 2, 2], bias: 0, nearClamp: 0 }],
              },
              world,
              undefined,
              hidden,
            )
            renderer.draw(target, clip, world, undefined, undefined, hidden)
            const encoder = d.createCommandEncoder()
            encoder.copyTextureToBuffer(
              { texture: depth, aspect: 'depth-only' },
              { buffer, bytesPerRow: 256 },
              [2, 2],
            )
            encoder.copyTextureToBuffer(
              { texture: target },
              { buffer, bytesPerRow: 256, offset: 512 },
              [2, 2],
            )
            d.queue.submit([encoder.finish()])
            await buffer.mapAsync(GPUMapMode.READ)
            const data = buffer.getMappedRange()
            const z = new Float32Array(data)
            const pixels = new Uint8Array(data, 512)
            const ids = [0, 1, 64, 65]
            frames.push({ z: ids.map((i) => z[i]!), alpha: ids.map((i) => pixels[4 * i + 3]!) })
            buffer.unmap()
          }
          renderer.destroy()
          const bad = mesh([1, 1])
          const first = bad.surfaces[0]!
          const skin = first.skinCoverage!
          let failure = ''
          try {
            const invalid = await createMakerRenderer(d, 'rgba8unorm', [
              {
                ...bad,
                surfaces: [
                  {
                    ...first,
                    skinCoverage: {
                      ...skin,
                      mask: { ...skin.mask!, image: { ...image, srgb: true } },
                    },
                  },
                ],
              },
            ])
            invalid.destroy()
          } catch (e) {
            failure = String(e)
          }
          return { frames, failure, validation: (await d.popErrorScope())?.message }
        } finally {
          d.destroy()
        }
      }, level)
      if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
      test.skip(!result, 'No WebGPU adapter on this host')
      if (!result) return
      expect(result.validation).toBeUndefined()
      expect(result.failure).toContain('skin coverage')
      const both = [0, 0, 0, 1],
        green = [0, 0, 1, 1],
        red = [0, 1, 0, 1],
        all = [1, 1, 1, 1]
      const masks = [
        both,
        green,
        red,
        all,
        green,
        both,
        red,
        both,
        [0, 0, 1, 0],
        both,
        all,
        green,
        green,
        all,
        red,
        both,
      ]
      expect(result.frames).toHaveLength(masks.length)
      for (const [i, frame] of result.frames.entries()) {
        const mask = masks[i]!
        expect(frame.alpha).toEqual(mask.map((x) => 255 * x))
        for (const [k, value] of frame.z.entries()) {
          const z = mask[k] && i !== 9 ? 0.25 : 1
          expect(Math.abs(value - z), 'frame ' + i + ', pixel ' + k).toBeLessThan(1e-6)
        }
      }
    },
  )
}
