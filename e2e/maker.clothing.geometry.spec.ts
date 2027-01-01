import { expect, test } from '@playwright/test'
import type { MakerMesh, MakerSurface, MakerClothingCoverage } from '../src/gpu/maker'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test('matches garment and emblem depth to visible coverage on ' + level, async ({ page }) => {
    await openRuntime(page)
    const result = await page.evaluate(async (level) => {
      const adapter = await navigator.gpu?.requestAdapter({ featureLevel: level })
      if (!adapter) return null
      const d = await adapter.requestDevice()
      d.pushErrorScope('validation')
      try {
        const path = '/gpu/maker.js'
        const { createMakerRenderer }: typeof import('../src/gpu/maker') = await import(path)
        const id = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
        const world = [Float64Array.from(id)]
        const clip = Float32Array.of(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, -1, -1, 0, 1)
        const unit = [1, 1, 0, 0] as const
        const n = 16
        const albedo = {
          width: n,
          height: n,
          srgb: true,
          repeat: false,
          format: 'rgba8' as const,
          pixels: Uint8Array.from({ length: 4 * n * n }, (_, i) => (i % 4 === 3 ? i >> 2 : 255)),
        }
        const image = {
          ...albedo,
          srgb: false,
          pixels: Uint8Array.from({ length: 4 * n * n }, (_, i) => {
            const x = (i >> 2) % n
            return i % 4 === 0 ? (x % 2 ? 128 : 127) : i % 4 === 1 ? (x < 8 ? 255 : 0) : 0
          }),
        }
        const mask = { image, maxAnisotropy: 1, scaleOffset: unit }
        const garment = { kind: 'garment', castShadows: true, channels: [1, 1] } as const
        const emblem = { kind: 'emblem', castShadows: true, receiveShadows: true } as const
        function mesh(
          clothingCoverage: MakerClothingCoverage,
          reverse = false,
          extra?: Partial<MakerSurface>,
        ): MakerMesh {
          return {
            name: 'cloth',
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
                indices: reverse ? Uint32Array.of(0, 2, 1) : Uint32Array.of(0, 1, 2),
                scaleOffset: unit,
                tint: [1, 1, 1, 0],
                albedo,
                clothingCoverage,
                ...extra,
              },
            ],
          }
        }
        function unbound(coverage: MakerClothingCoverage) {
          const source = mesh(coverage)
          const { albedo: removed, ...surface } = source.surfaces[0]!
          return { ...source, surfaces: [surface] }
        }
        const meshes = [
          mesh(garment),
          mesh(garment, true),
          mesh(emblem),
          mesh(emblem, true),
          mesh({ ...garment, mask }),
          mesh({ ...garment, mask, channels: [0.5, 1] }),
          mesh({ ...garment, mask, channels: [0.501, 0] }),
          mesh({ ...garment, mask: { ...mask, scaleOffset: [-1, 1, 1, 0] } }, true, {
            scaleOffset: [1, -1, 0, 1],
          }),
          mesh({ ...emblem, castShadows: false }, false, { scaleOffset: [-1, 1, 1, 0] }),
          mesh({ ...garment, castShadows: false }),
          unbound(garment),
          unbound(emblem),
        ]
        const renderer = await createMakerRenderer(d, 'rgba8unorm', meshes)
        const usage = GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT
        const target = d.createTexture({ size: [n, n], format: 'rgba8unorm', usage })
        const depth = d.createTexture({ size: [n, n], format: 'depth32float', usage })
        const read = d.createBuffer({
          size: 512 * n,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        })
        const frames = []
        const changes = [
          [0, 1],
          [1, 0],
          [0, 0],
          [1, 1],
        ] as const
        for (const slot of [...meshes.keys(), ...changes.map(() => 4)]) {
          const next = changes[frames.length - meshes.length]
          if (next) renderer.updateCoverage(slot, next)
          const hidden = new Set(meshes.keys())
          hidden.delete(slot)
          renderer.drawShadows(
            {
              depth,
              loadOp: 'clear',
              views: [{ clip, rect: [0, 0, n, n], bias: 0, nearClamp: 0 }],
            },
            world,
            undefined,
            hidden,
          )
          renderer.draw(target, clip, world, undefined, undefined, hidden)
          const encoder = d.createCommandEncoder()
          encoder.copyTextureToBuffer(
            { texture: depth, aspect: 'depth-only' },
            { buffer: read, bytesPerRow: 256 },
            [n, n],
          )
          encoder.copyTextureToBuffer(
            { texture: target },
            { buffer: read, offset: n * 256, bytesPerRow: 256 },
            [n, n],
          )
          d.queue.submit([encoder.finish()])
          await read.mapAsync(GPUMapMode.READ)
          const buffer = read.getMappedRange()
          const z = new Float32Array(buffer),
            rgba = new Uint8Array(buffer, n * 256)
          const samples = Array.from(
            { length: n * n },
            (_, i) => (n - 1 - Math.floor(i / n)) * 64 + (i % n),
          )
          frames.push({
            alpha: samples.map((i) => rgba[i * 4 + 3]),
            depth: samples.map((i) => z[i]!),
          })
          read.unmap()
        }
        const writeErrors = []
        for (const write of [
          () => renderer.updateCoverage(2, [1, 1]),
          () => renderer.updateCoverage(4, [NaN, 0]),
          () => renderer.updateCoverage(4, [1, 1], 1),
          () => {
            renderer.destroy()
            renderer.updateCoverage(4, [1, 1])
          },
        ]) {
          try {
            write()
          } catch (e) {
            writeErrors.push(String(e))
          }
        }
        const errors = []
        for (const invalid of [
          mesh(garment, false, { skinCoverage: { castShadows: false, channels: [1, 1] } }),
          mesh({ ...garment, mask: { ...mask, image: albedo } }),
          mesh({ ...garment, channels: [NaN, 1] }),
          mesh(emblem, false, { albedo: new Uint8Array(4) }),
        ]) {
          try {
            const r = await createMakerRenderer(d, 'rgba8unorm', [invalid])
            r.destroy()
          } catch (e) {
            errors.push(String(e))
          }
        }
        return { frames, errors, writeErrors, validation: (await d.popErrorScope())?.message }
      } finally {
        d.destroy()
      }
    }, level)
    if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
    test.skip(!result, 'No WebGPU adapter on this host')
    if (!result) return
    expect(result.validation).toBeUndefined()
    expect(result.errors).toEqual(
      [
        'clothing coverage',
        'garment coverage',
        'Non-finite material parameters',
        'clothing coverage',
      ].map((s) => expect.stringContaining(s)),
    )
    expect(result.writeErrors).toEqual(
      [
        'Missing Maker coverage channels',
        'Non-finite coverage channels',
        'Missing Maker coverage channels',
        'Inactive Maker renderer',
      ].map((s) => expect.stringContaining(s)),
    )
    expect(result.frames).toHaveLength(16)
    for (const [slot, frame] of result.frames.entries()) {
      const keep = Array.from({ length: 256 }, (_, i) => {
        const x = i % 16,
          y = Math.floor(i / 16)
        switch (slot) {
          case 2:
            return i >= 26
          case 10:
            return true
          case 11:
          case 3:
            return false
          case 15:
          case 4:
            return i >= 128 && x % 2 === 1 && x < 8
          case 12:
          case 5:
            return i >= 128 && x < 8
          case 13:
          case 6:
            return i >= 128 && x % 2 === 1
          case 7:
            return y < 8 && x % 2 === 0 && x >= 8
          case 8:
            return y * 16 + 15 - x >= 26
          default:
            return i >= 128
        }
      })
      expect(frame.alpha, 'color ' + slot).toEqual(keep.map((v) => (v ? 255 : 0)))
      const errors = frame.depth.map((z, i) =>
        Math.abs(z - (keep[i] && slot !== 8 && slot !== 9 ? 0.25 : 1)),
      )
      expect(Math.max(...errors), 'depth ' + slot).toBeLessThan(1e-6)
    }
  })
}
