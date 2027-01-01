import { expect, test } from '@playwright/test'
import type { MakerMesh, MakerSurface } from '../src/gpu/maker'
import type { MakerItemMaterial } from '../src/scene/makerItem'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test('resolves Maker item cutout, ink and shadow coverage on ' + level, async ({ page }) => {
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
        const alpha = [0, 63, 64, 95, 96, 112, 127, 255]
        const albedo = map(alpha.flatMap((a) => [102, 102, 102, a])).image
        const stripe = map(alpha.flatMap((_, i) => [0, 0, i < 4 ? 0 : 255, 255]))
        const env = {
          ambientShadow: [0, 0, 0, 0] as const,
          ramp: map([255, 0, 0, 0]).image,
          rampST: scaleOffset,
          rampAnisotropy: 1,
          item: { quality: 'disabled' as const, lineWidth: 0, line: [1, 1, 1, 0.5] as const },
        }
        const item: MakerItemMaterial = {
          castShadows: true,
          receiveShadows: true,
          second: [0, 1, 0],
          third: [0, 0, 1],
          shadow: [1, 1, 1],
          clock: [0, 0, 0, 0],
          lineScale: 1,
          specularHeight: 1,
          specularPower: 0,
          directSpecular: 0,
          rimPower: 1,
          rimIntensity: 0,
          shadowExtend: 0,
          alternateExtend: 0,
          alternateWeight: 0,
          detailInk: 0,
          detailRamp: 0,
        }
        function mesh(surface: Partial<MakerSurface>, back = false, z = 0.25): MakerMesh {
          return {
            name: 'item',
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
                queue: 2450,
                indices: back ? Uint32Array.of(0, 2, 1) : Uint32Array.of(0, 1, 2),
                scaleOffset,
                tint: [1, 0, 0, 0],
                ...surface,
              },
            ],
          }
        }
        const palette = map([255, 0, 0, 0, 255, 255, 0, 0, 255, 255, 255, 0, 0, 0, 0, 0])
        const meshes = [
          mesh({ albedo, item }),
          mesh({ albedo, item }, true),
          mesh({ albedo, item: { ...item, castShadows: false }, scaleOffset: [-1, 1, 1, 0] }),
          mesh({ item: { ...item, colors: palette } }),
          mesh({ item: { ...item, line: stripe, clock: [0.5, 0.5, 1, 1] } }),
          mesh({ item: { ...item, receiveShadows: false } }),
          mesh({ item }),
          // A later opaque triangle detects depth writes even for zero-alpha ink.
          mesh({ queue: 2500, tint: [0, 1, 0, 1] }, false, 0.5),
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
        const depth = d.createTexture({ size: [8, 1], format: 'depth32float', usage })
        const target = d.createTexture({ size: [8, 1], format: 'rgba32float', usage })
        const dark = d.createTexture({
          size: [8, 1],
          format: 'r8unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        })
        d.queue.writeTexture({ texture: dark }, new Uint8Array(8), {}, [8, 1])
        const read = d.createBuffer({
          size: 512,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        })
        async function draw(slot: number, seconds = 0, witness = false) {
          const hidden = new Set(meshes.keys())
          hidden.delete(slot)
          if (witness) hidden.delete(7)
          renderer.drawShadows(
            {
              depth,
              loadOp: 'clear',
              views: [{ clip, rect: [0, 0, 8, 1], bias: 0, nearClamp: 0 }],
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
            { toLight: [0, 0, -1], color: [1, 1, 1] },
            {
              position: [0.5, 0.5, -1],
              ...(renderer.hasAnimatedItems(hidden) && { seconds }),
              ...(slot === 5 || slot === 6 ? { screenShadow: dark } : {}),
            },
          )
          const enc = d.createCommandEncoder()
          enc.copyTextureToBuffer(
            { texture: depth, aspect: 'depth-only' },
            { buffer: read, bytesPerRow: 256 },
            [8, 1],
          )
          enc.copyTextureToBuffer(
            { texture: target },
            { buffer: read, offset: 256, bytesPerRow: 256 },
            [8, 1],
          )
          d.queue.submit([enc.finish()])
          await read.mapAsync(GPUMapMode.READ)
          const data = read.getMappedRange()
          const z = Array.from(new Float32Array(data, 0, 8))
          const px = new Float32Array(data, 256, 32)
          const decode = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
          const pixels = alpha.map((_, i) =>
            Array.from(px.subarray(i * 4, i * 4 + 4), (v, j) => (j === 3 ? v : decode(v))),
          )
          read.unmap()
          return { pixels, z }
        }
        const front = await draw(0),
          back = await draw(1),
          flipped = await draw(2)
        const behind = await draw(0, 0, true),
          shell = await draw(1, 0, true)
        const colors = await draw(3),
          start = await draw(4),
          rotated = await draw(4, Math.PI)
        const unshadowed = await draw(5),
          shadowed = await draw(6),
          restored = await draw(4)
        const rotation = [renderer.hasAnimatedItems(), renderer.hasAnimatedItems(new Set([4]))]
        renderer.destroy()
        const errors = []
        for (const invalid of [
          mesh({ item, skinCoverage: { castShadows: true, channels: [1, 1] } }),
          mesh({
            item: { ...item, detail: { ...stripe, image: { ...stripe.image, srgb: true } } },
          }),
          mesh({ item: { ...item, lineScale: NaN } }),
        ]) {
          try {
            const r = await createMakerRenderer(
              d,
              'rgba32float',
              [invalid],
              undefined,
              undefined,
              env,
            )
            r.destroy()
          } catch (e) {
            errors.push(String(e))
          }
        }
        return {
          front,
          back,
          flipped,
          behind,
          shell,
          colors,
          start,
          rotated,
          unshadowed,
          shadowed,
          restored,
          rotation,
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
    expect(result.rotation).toEqual([true, false])
    expect(result.errors).toEqual([
      expect.stringContaining('incompatible Maker item inputs'),
      expect.stringContaining('Invalid Maker item maps'),
      expect.stringContaining('Non-finite item material'),
    ])
    const {
      front,
      back,
      flipped,
      behind,
      shell,
      colors,
      start,
      rotated,
      unshadowed,
      shadowed,
      restored,
    } = result
    const near = (got: number, want: number) => expect(Math.abs(got - want)).toBeLessThan(0.003)
    for (const [i, a] of result.alpha.entries()) {
      const z = a >= 64 ? 0.25 : 1
      for (const row of [front, back]) expect(row.z[i]).toBeCloseTo(z, 6)
      expect(flipped.z[i]).toBe(1)
      const opacity = a >= 96 ? Math.min(1, (4 * a) / 255 - 1) : 0
      near(front.pixels[i]![3]!, opacity)
      near(back.pixels[i]![3]!, opacity)
      near(flipped.pixels[7 - i]![3]!, opacity)
      near(front.pixels[i]![0]!, a >= 96 ? 0.4 : 0)
      const ink = a >= 64 ? 0.32 : 0
      near(back.pixels[i]![0]!, ink * (1 - opacity) + (a >= 96 ? 0.4 * 0.66 : 0))
      near(behind.pixels[i]![1]!, a >= 96 ? 0.4 : 1)
      near(shell.pixels[i]![1]!, a < 64 ? 1 : back.pixels[i]![1]!)
      near(start.pixels[i]![0]!, i < 4 ? 1 : 0)
      near(rotated.pixels[i]![0]!, i < 4 ? 0 : 1)
      near(unshadowed.pixels[i]![0]!, 1)
      near(shadowed.pixels[i]![0]!, 0.8)
    }
    expect(restored).toEqual(start)
    // The mask is sampled at half the output resolution. Test the pure
    // endpoints and the two successive dye overrides at interior texels.
    for (const [i, want] of [
      [0, [1, 0, 0]],
      [2, [0.25, 0.75, 0]],
      [4, [0, 0.25, 0.75]],
      [7, [1, 1, 1]],
    ] as const)
      want.forEach((v, j) => near(colors.pixels[i]![j]!, v))
  })
}
