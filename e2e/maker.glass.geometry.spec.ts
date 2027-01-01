import { expect, test } from '@playwright/test'
import type { MakerMesh, MakerSurface } from '../src/gpu/maker'
import type { MakerGlass } from '../src/scene/makerGlass'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test(
    'resolves Maker glass reflection, blending and independent depth on ' + level,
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
          const identity = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
          const clip = Float32Array.of(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, -1, -1, 0, 1)
          const world = [Float64Array.from(identity)]
          const scaleOffset = [1, 1, 0, 0] as const
          function map(bytes: number[]) {
            return {
              image: {
                width: bytes.length / 4,
                height: 1,
                srgb: false,
                repeat: false,
                format: 'rgba8' as const,
                pixels: Uint8Array.from(bytes),
              },
              scaleOffset,
            }
          }
          const alpha = [0, 64, 128, 255]
          const albedo = map(alpha.flatMap((a) => [102, 0, 0, a])).image
          const ramp = map([0, 0, 0, 255])
          const env = {
            ambientShadow: [0, 0, 0, 1] as const,
            ambientLight: [0.25, 0, 0] as const,
            ramp: ramp.image,
            rampST: scaleOffset,
            rampAnisotropy: 1,
          }
          const glass: MakerGlass = {
            fourth: [1, 1, 1, 0.5],
            shadow: [1, 1, 1],
            inverse: 0,
            sort: 0,
            rimPower: 1,
            quality: 'disabled',
            ramp,
          }
          function mesh(surface: Partial<MakerSurface>, back = false, z = 0.25): MakerMesh {
            return {
              name: 'glass',
              positions: Float32Array.of(0, 0, z, 0, 2, z, 2, 0, z),
              normals: Float32Array.of(0, 0, -1, 0, 0, -1, 0, 0, -1),
              basis: {
                normals: 'linear',
                tangents: Float32Array.of(1, 0, 0, -1, 1, 0, 0, -1, 1, 0, 0, -1),
              },
              uv: Float32Array.of(0, 0, 0, 2, 2, 0),
              bones: [0],
              inverseBind: identity,
              joints: new Int32Array(12),
              weights: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
              surfaces: [
                {
                  queue: 4010,
                  indices: back ? Uint32Array.of(0, 2, 1) : Uint32Array.of(0, 1, 2),
                  scaleOffset,
                  tint: [0, 0, 0, 0],
                  ...surface,
                },
              ],
            }
          }
          const clear = { albedo, glass, castSolidShadows: true }
          const meshes = [
            mesh(clear),
            mesh(clear, true),
            mesh({ ...clear, castSolidShadows: false, scaleOffset: [-1, 1, 1, 0] }),
            mesh({
              ...clear,
              tint: [0, 1, 0, 0],
              glass: { ...glass, ramp: map([0, 102, 0, 255]) },
            }),
            mesh({ queue: 3000, tint: [0, 0, 1, 1] }, false, 0.75),
            mesh({ queue: 4100, tint: [0, 1, 0, 1] }, false, 0.5),
            mesh({ queue: 3000, tint: [0, 0, 1, 1] }, false, 0.125),
          ]
          const renderer = await createMakerRenderer(
            d,
            'rgba32float',
            meshes,
            undefined,
            undefined,
            env,
          )
          const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC
          const depth = d.createTexture({ size: [4, 1], format: 'depth32float', usage })
          const target = d.createTexture({ size: [4, 1], format: 'rgba32float', usage })
          const read = d.createBuffer({
            size: 512,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          })
          async function draw(slot: number, light = true, ...other: number[]) {
            const hidden = new Set(meshes.keys())
            hidden.delete(slot)
            for (const i of other) hidden.delete(i)
            renderer.drawShadows(
              {
                depth,
                loadOp: 'clear',
                views: [{ clip, rect: [0, 0, 4, 1], bias: 0, nearClamp: 0 }],
              },
              world,
              undefined,
              hidden,
            )
            renderer.draw(
              target,
              clip,
              world,
              undefined,
              undefined,
              hidden,
              undefined,
              undefined,
              light ? { toLight: [0, 0, -1], color: [1, 1, 1] } : null,
              { position: [0.5, 0.5, -100] },
            )
            const enc = d.createCommandEncoder()
            enc.copyTextureToBuffer(
              { texture: depth, aspect: 'depth-only' },
              { buffer: read, bytesPerRow: 256 },
              [4, 1],
            )
            enc.copyTextureToBuffer(
              { texture: target },
              { buffer: read, offset: 256, bytesPerRow: 256 },
              [4, 1],
            )
            d.queue.submit([enc.finish()])
            await read.mapAsync(GPUMapMode.READ)
            const data = read.getMappedRange()
            const z = Array.from(new Float32Array(data, 0, 4))
            const px = new Float32Array(data, 256, 16)
            const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
            const pixels = alpha.map((_, i) =>
              Array.from(px.subarray(i * 4, i * 4 + 4), (v, j) => (j === 3 ? v : decode(v))),
            )
            read.unmap()
            return { pixels, z }
          }
          const front = await draw(0),
            back = await draw(1),
            reversed = await draw(2)
          const reflection = await draw(3),
            dark = await draw(0, false)
          const layered = await draw(0, true, 4, 5),
            occluded = await draw(0, true, 6)
          const restored = await draw(0)
          renderer.destroy()
          const errors = []
          const { ambientLight, ...noSky } = env
          const { basis, ...flat } = mesh(clear)
          for (const [input, environment] of [
            [flat, env],
            [mesh(clear), noSky],
            [mesh({ albedo, glass }), env],
            [mesh({ ...clear, glass: { ...glass, sort: NaN } }), env],
          ] as const) {
            try {
              const invalid = await createMakerRenderer(
                d,
                'rgba32float',
                [input],
                undefined,
                undefined,
                environment,
              )
              invalid.destroy()
            } catch (e) {
              errors.push(String(e))
            }
          }
          return {
            front,
            back,
            reversed,
            reflection,
            dark,
            layered,
            occluded,
            restored,
            alpha,
            errors,
            validation: (await d.popErrorScope())?.message,
          }
        } finally {
          d.destroy()
        }
      }, level)
      if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
      test.skip(!result, 'No WebGPU adapter on this host')
      if (!result) return
      expect(result.validation).toBeUndefined()
      expect(result.errors).toEqual([
        expect.stringContaining('incompatible Maker glass inputs'),
        expect.stringContaining('invalid Maker glass ambient'),
        expect.stringContaining('incompatible Maker glass inputs'),
        expect.stringContaining('Non-finite glass material'),
      ])
      const { front, back, reversed, reflection, dark, layered, occluded, restored } = result
      expect(restored).toEqual(front)
      for (const [i, a] of result.alpha.entries()) {
        const opacity = (0.5 * a) / 255
        const red = 0.4 * 1.5 * 1.25 * opacity
        const check = (px: number[], ...expected: number[]) =>
          expected.forEach((v, j) => expect(Math.abs(px[j]! - v)).toBeLessThan(0.003))
        // A flat depth32float triangle at 1/4 receives a one-unit caster bias.
        const depth = 0.25 + 2 ** -25
        expect(front.z[i]).toBe(depth)
        expect(back.z[i]).toBe(depth)
        expect(reversed.z[i]).toBe(1)
        check(front.pixels[i]!, red, 0, 0, opacity)
        check(back.pixels[i]!, 0, 0, 0, 0)
        check(reversed.pixels[3 - i]!, red, 0, 0, opacity)
        // Green reflects the ramp (0.4) and the normal-incidence sheen (0.2).
        check(reflection.pixels[i]!, red, 0.3 * opacity, 0, opacity)
        check(dark.pixels[i]!, 0, 0, 0, opacity)
        // Even at zero opacity, the later green triangle must fail the depth test.
        check(layered.pixels[i]!, red, 0, 1 - opacity, 1)
        check(occluded.pixels[i]!, 0, 0, 1, 1)
      }
    },
  )
}
