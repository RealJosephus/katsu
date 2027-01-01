import { expect, test } from '@playwright/test'
import type { MakerMesh, MakerSurface } from '../src/gpu/maker'
import type { MakerShadowView } from '../src/gpu/makerShadows'
import type { MakerHair } from '../src/scene/makerHair'
import type { Point } from '../src/scene/camera'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test(
    'shades Maker hair, clips the outline and follows the current shadow mask on ' + level,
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
          const world = [Float64Array.from(identity)]
          const scaleOffset = [1, 1, 0, 0] as const
          function pixel(r: number, g: number, b: number, a = 255) {
            return {
              width: 1,
              height: 1,
              format: 'rgba8' as const,
              srgb: false,
              repeat: false,
              pixels: Uint8Array.of(r, g, b, a),
            }
          }
          const red = pixel(255, 0, 0),
            black = pixel(0, 0, 0)
          const ramp = { ...red, width: 2, pixels: Uint8Array.of(...black.pixels, ...red.pixels) }
          const gloss = {
            ...red,
            width: 16,
            repeat: true,
            pixels: Uint8Array.from(
              Array.from({ length: 16 }, (_, i) => [i === 1 ? 255 : 0, 0, 0, 255]).flat(),
            ),
          }
          const uv = Float32Array.of(0, 0, 0, 2, 2, 0)
          const indices = Uint32Array.of(0, 1, 2)
          const reverse = Uint32Array.of(0, 2, 1)
          const tint = [0.5, 0.25, 0.125, 1] as const
          const props: MakerHair = {
            glossUV: Float32Array.from(
              Array(3)
                .fill([1 / 32, 0.75])
                .flat(),
            ),
            second: [0, 1, 0],
            third: [0, 0, 1],
            shadow: [0.5, 0.5, 0.5],
            line: [0.25, 0.75, 0.5],
            colors: { image: red, scaleOffset },
            detail: { image: black, scaleOffset },
            gloss: { image: black, scaleOffset },
            glossHeight: 1,
            rimPower: 0,
            rimIntensity: 0,
            shadowExtend: 0.8,
            castShadows: true,
            receiveShadows: true,
          }
          function part(
            surface: Partial<MakerSurface> = {},
            hair: Partial<MakerHair> = {},
            sign = -1,
          ): MakerMesh {
            return {
              name: 'hair',
              bones: [0],
              inverseBind: identity,
              uv,
              joints: new Int32Array(12),
              positions: Float32Array.of(-1, -1, 0.5, -1, 3, 0.5, 3, -1, 0.5),
              weights: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
              normals: Float32Array.of(0, 0, -1, 0, 0, -1, 0, 0, -1),
              basis: {
                normals: 'linear',
                tangents: Float32Array.from(Array(3).fill([1, 0, 0, sign]).flat()),
              },
              surfaces: [
                {
                  queue: 2000,
                  tint,
                  scaleOffset,
                  indices,
                  hair: { ...props, ...hair },
                  ...surface,
                },
              ],
            }
          }
          const front = { layer: 'frontHair', queue: 2850 } as const
          const alpha = { albedo: pixel(255, 255, 255, 128) }
          const strand = { gloss: { image: gloss, scaleOffset } }
          const band = {
            gloss: { image: { ...ramp, width: 1, height: 2 }, scaleOffset },
            glossHeight: 0,
          }
          const eyebrow: MakerMesh = {
            ...part(),
            surfaces: [
              {
                layer: 'brow',
                queue: 2800,
                scaleOffset,
                indices,
                tint: [0, 1, 0, 1],
                shadowColor: [1, 1, 1],
              },
            ],
          }
          const skin: MakerMesh = {
            ...part(),
            positions: Float32Array.of(-1, -1, 0.25, -1, 3, 0.25, 3, -1, 0.25),
            surfaces: [
              {
                queue: 2350,
                tint,
                scaleOffset,
                indices,
                skinCoverage: {
                  castShadows: true,
                  channels: [1, 0],
                  mask: { image: ramp, scaleOffset, maxAnisotropy: 1 },
                },
              },
            ],
          }
          const meshes = [
            part(),
            part(front),
            part({ indices: reverse }),
            part({ ...front, indices: reverse }),
            part(alpha),
            part({ ...alpha, ...front }),
            part({ albedo: pixel(255, 255, 255, 127) }),
            part({}, { alpha: { image: pixel(100, 255, 255), scaleOffset } }),
            part({}, { colors: { image: pixel(255, 255, 255), scaleOffset } }),
            part({}, { detail: { image: pixel(0, 255, 0), scaleOffset } }),
            part({}, strand),
            part(front, strand),
            part({}, band),
            part({}, band, 1),
            part({}, { receiveShadows: false }),
            eyebrow,
            part({ indices: reverse }, { detail: { image: pixel(0, 0, 255), scaleOffset } }),
            part({}, { viewRamp: { image: black, scaleOffset } }),
            part({}, { rimIntensity: 1 }),
            part({}, { normal: { image: pixel(255, 127, 255, 127), scaleOffset } }),
            part({}, { normal: { image: pixel(255, 128, 255, 128), scaleOffset } }),
            part({}, { castShadows: false }),
            skin,
          ]
          const format = 'rgba32float'
          const environment = {
            ambientShadow: [0.25, 0.25, 0.25, 0],
            rampST: [2, 1, 0.5, 0],
            rampAnisotropy: 1,
            ramp,
            hair: { lineWidth: 1, quality: 'disabled' },
          } as const
          const renderer = await createMakerRenderer(
            d,
            format,
            meshes,
            undefined,
            undefined,
            environment,
          )
          const target = d.createTexture({
            size: [1, 1],
            format,
            usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT,
          })
          const staging = d.createBuffer({
            size: 16,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
          })
          const mask = d.createTexture({
            size: [1, 1],
            format: 'r8unorm',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          })
          const straight: Point = [0, 0, -1],
            tilted: Point = [0, 0.5, 0.5 - Math.sqrt(0.75)]
          async function read(
            slot: number,
            shadow?: number,
            eye: Point = straight,
            toLight: Point = straight,
            withBrow = false,
          ) {
            const hidden = new Set(meshes.keys())
            hidden.delete(slot)
            if (withBrow) hidden.delete(15)
            const light = {
              toLight,
              color: [1, 1, 1] as const,
            }
            if (shadow !== undefined)
              d.queue.writeTexture({ texture: mask }, Uint8Array.of(shadow), {}, [1, 1])
            renderer.draw(
              target,
              identity,
              world,
              undefined,
              undefined,
              hidden,
              undefined,
              undefined,
              light,
              { position: eye, ...(shadow !== undefined && { screenShadow: mask }) },
            )
            const cmd = d.createCommandEncoder()
            cmd.copyTextureToBuffer({ texture: target }, { buffer: staging }, [1, 1])
            d.queue.submit([cmd.finish()])
            await staging.mapAsync(GPUMapMode.READ)
            const rgba = [...new Float32Array(staging.getMappedRange())]
            staging.unmap()
            return rgba.map((c, i) =>
              i === 3 ? c : c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
            )
          }
          const frames = [
            await read(0),
            await read(0, 0),
            await read(0, 128),
            await read(0),
            await read(1, 0),
            await read(2),
            await read(3),
            await read(4),
            await read(5),
            await read(6),
            await read(7),
            await read(8),
            await read(9),
            await read(9, 0),
            await read(10),
            await read(11),
            await read(12, undefined, tilted),
            await read(13, undefined, tilted),
            await read(14, 0),
            await read(1, undefined, straight, straight, true),
            await read(3, undefined, straight, straight, true),
            await read(16),
            await read(17),
            await read(0, undefined, straight, [0, 0, 1]),
            await read(18, undefined, [1, 0, 0.5]),
            await read(0, undefined, straight, [1, 0, 0]),
            await read(19, undefined, straight, [1, 0, 0]),
            await read(20, undefined, straight, [1, 0, 0]),
          ]
          function error(mask?: GPUTexture) {
            try {
              renderer.draw(
                target,
                identity,
                world,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                null,
                mask && { position: straight, screenShadow: mask },
              )
            } catch (e) {
              return String(e)
            }
            return ''
          }
          const failures = [error(), error(target)]
          const depth = d.createTexture({
            size: [2, 2],
            format: 'depth32float',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
          })
          const zBuffer = d.createBuffer({
            size: 512,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          })
          const full: MakerShadowView = {
            clip: identity,
            rect: [0, 0, 2, 2],
            bias: 0,
            nearClamp: 0,
          }
          async function capture(
            slot: number | number[],
            views: MakerShadowView[] = [full],
            translation = 0,
            loadOp: GPULoadOp = 'clear',
          ) {
            const hidden = new Set(meshes.keys())
            for (const id of typeof slot === 'number' ? [slot] : slot) hidden.delete(id)
            const bone = Float64Array.from(identity)
            bone[14] = translation
            renderer.drawShadows({ depth, views, loadOp }, [bone], undefined, hidden)
            const cmd = d.createCommandEncoder()
            cmd.copyTextureToBuffer(
              { texture: depth, aspect: 'depth-only' },
              { buffer: zBuffer, bytesPerRow: 256 },
              [2, 2],
            )
            d.queue.submit([cmd.finish()])
            await zBuffer.mapAsync(GPUMapMode.READ)
            const z = new Float32Array(zBuffer.getMappedRange())
            const result = [z[0]!, z[1]!, z[64]!, z[65]!]
            zBuffer.unmap()
            return result
          }
          const wide = identity.slice()
          wide[0] = wide[5] = wide[15] = 2
          const near = identity.slice()
          near[14] = -0.75
          const cascades: MakerShadowView[] = [
            { ...full, rect: [0, 0, 1, 1], bias: 0.125 },
            { ...full, rect: [1, 0, 1, 1], bias: 0.25, clip: wide },
            { ...full, rect: [0, 1, 1, 1], clip: near, nearClamp: 1 },
            { ...full, rect: [1, 1, 1, 1], clip: near },
          ]
          const depths = [
            await capture(0, cascades),
            await capture(3),
            await capture(5, [full], -0.25),
            await capture(2, [full], 0.125, 'load'),
            await capture(2, [full], 0.125),
            await capture(6),
            await capture(7),
            await capture(14),
            await capture(21),
            await capture(15),
            await capture([0, 22]),
            await capture([0, 22], cascades),
          ]
          try {
            await capture(0, [{ ...full, rect: [1, 0, 2, 2] }])
          } catch (e) {
            failures.push(String(e))
          }
          renderer.destroy()
          return { frames, depths, failures, validation: (await d.popErrorScope())?.message }
        } finally {
          d.destroy()
        }
      }, level)
      if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
      test.skip(!result, 'No WebGPU adapter on this host')
      if (!result) return
      expect(result.validation).toBeUndefined()
      expect(result.failures[0]).toContain('camera position')
      expect(result.failures[1]).toContain('shadow mask')
      expect(result.failures[2]).toContain('shadow view')
      const depthValues = [
        [0.625, 0.3125, 0, 1],
        ...[0.5, 0.25, 0.25, 0.625, 1, 1, 0.5, 1, 1].map((z) => [z, z, z, z]),
        [0.5, 0.25, 0.5, 0.25],
        [0.375, 0.1875, 0, 1],
      ]
      expect(result.depths).toHaveLength(depthValues.length)
      for (const [i, row] of result.depths.entries())
        for (const [k, v] of row.entries())
          expect(
            Math.abs(v - depthValues[i]![k]!),
            'depth ' + i + ', pixel ' + k + ' got ' + v,
          ).toBeLessThan(1e-6)
      const dye = (k = 1, a = 1) => [0.5 * k, 0.25 * k, 0.125 * k, a]
      const ink = [0.25, 0.625, 0.125, 0],
        clear = [0, 0, 0, 0]
      const alpha = 128 / 255
      const shine = (v: number) => [0.5 + v, 0.25 + v, 0.125 + v, 1]
      const brow = [0, 1, 0, 1]
      const grazing = (value: number) => dye(0.25 + 0.75 * (0.5 + 4 * ((2 * value) / 255 - 1)))
      // Shell fragments carry RGB even at zero alpha. At a fully green detail
      // texel the second shadow factor falls to 0.4 when the light is blocked.
      const expected = [
        dye(),
        dye(0.25),
        dye(0.25 + 0.75 * alpha),
        dye(),
        dye(),
        ink,
        ink,
        dye(1, alpha),
        dye(alpha, alpha ** 2),
        clear,
        clear,
        [0, 0, 1, 1],
        dye(0.25),
        dye(0.1),
        shine(0.08),
        shine(0.16),
        dye(1 - 0.75 * 0.008),
        [1, 1, 1, 1],
        dye(),
        brow,
        brow,
        dye(0.66 * 0.25),
        dye(0.25),
        dye(0.25),
        [1, 0.58, 0.455, 1],
        grazing(127),
        grazing(127),
        grazing(128),
      ]
      expect(result.frames).toHaveLength(expected.length)
      expect(result.frames[25]).toEqual(result.frames[26])
      for (const [i, frame] of result.frames.entries())
        for (const [k, v] of frame.entries())
          expect(
            Math.abs(v - expected[i]![k]!),
            'frame ' + i + ', channel ' + k + ' got ' + v,
          ).toBeLessThan(0.003)
    },
  )
}
