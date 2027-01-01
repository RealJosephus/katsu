import { expect, test } from '@playwright/test'
import type { MakerMesh, MakerSurface } from '../src/gpu/maker'
import type { MakerGarmentMaterial } from '../src/scene/makerGarment'
import type { MakerGarmentSource } from '../src/scene/makerGarmentBase'
import type { MakerEnvironment } from '../src/scene/makerHair'
import type { MakerDirectLight } from '../src/scene/makerEyeLight'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test('shades Maker garments and clips both fill and shell on ' + level, async ({ page }) => {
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
        const clip = Float32Array.of(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, -1, -1, 0.5, 1)
        const unit = [1, 1, 0, 0] as const
        function map(bytes: number[], srgb = false) {
          return {
            image: {
              width: bytes.length / 4,
              height: 1,
              srgb,
              repeat: false,
              format: 'rgba8' as const,
              pixels: Uint8Array.from(bytes),
            },
            scaleOffset: unit,
          }
        }
        const env: MakerEnvironment = {
          ambientShadow: [0, 0, 0, 0],
          ramp: map([0, 0, 0, 255, 255, 0, 0, 255]).image,
          rampST: unit,
          rampAnisotropy: 1,
          garment: { quality: 'disabled', lineWidth: 0.8, line: [1, 0, 1, 0.5] },
        }
        const material: MakerGarmentMaterial = {
          shadow: [1, 1, 1],
          specular: [1, 1, 1, 0],
          specularPower: 0,
          specularHeight: 1,
          directSpecular: 0,
          nailPower: 0,
          shadowExtend: 0,
          alternateExtend: 0,
          rimPower: 0,
          rimIntensity: 0,
          detailInk: 0,
          detailRamp: 0,
          receiveShadows: true,
        }
        const coverage = { kind: 'garment', castShadows: true, channels: [1, 1] } as const
        const base = map([153, 51, 102, 255]).image
        const liquid = {
          tiling: [0, 0, 1, 1] as const,
          amounts: [2, 0, 0, 0, 0] as const,
          regions: map([255, 0, 0, 255]),
          color: map([102, 0, 0, 255]),
          normal: map([0, 127, 255, 127]),
        }
        const alternate = {
          line: map([255, 0, 0, 255]),
          alternateRamp: {
            image: map([0, 0, 0, 255, 255, 0, 0, 255], true).image,
            scaleOffset: [1, 1, 1, 0] as const,
          },
        }
        function mesh(
          controls: Partial<MakerGarmentMaterial> = {},
          extra: Partial<MakerSurface> = {},
          back = false,
          small = false,
        ): MakerMesh {
          const n = small ? [0.8, 0, -0.6] : [0, 0, -1]
          const t = small ? [0.6, 0, 0.8, -1] : [1, 0, 0, -1]
          const points = Float32Array.of(0, 0, 0, 0, 2, 0, 2, 0, 0)
          return {
            name: 'garment',
            positions: small
              ? points.map((v, i) => (i % 3 === 2 ? v : (v - 0.5) / 64 + 0.5))
              : points,
            normals: Float32Array.from([...n, ...n, ...n]),
            uv: Float32Array.of(0, 0, 0, 2, 2, 0),
            basis: { normals: 'linear', tangents: Float32Array.from([...t, ...t, ...t]) },
            bones: [0],
            inverseBind: id,
            joints: new Int32Array(12),
            weights: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
            surfaces: [
              {
                queue: 2450,
                indices: back ? Uint32Array.of(0, 2, 1) : Uint32Array.of(0, 1, 2),
                scaleOffset: unit,
                tint: [1, 1, 1, 1],
                albedo: base,
                clothingCoverage: coverage,
                garment: { ...material, ...controls },
                ...extra,
              },
            ],
          }
        }
        const mask = {
          ...map(
            [0, 1, 2, 3, 4, 5, 6, 7].flatMap((x) => [
              x === 2 || x === 3 ? 127 : 255,
              x === 4 || x === 5 ? 127 : 255,
              0,
              255,
            ]),
          ),
          maxAnisotropy: 1,
        }
        const cut = map(
          [127, 128, 255, 255, 255, 255, 255, 128].flatMap((a) => [153, 51, 102, a]),
        ).image
        const meshes = [
          mesh(),
          mesh({ receiveShadows: false }),
          mesh({ normal: map([0, 127, 255, 255]) }),
          mesh({ detail: map([102, 0, 0, 255]), specularPower: 1 }),
          mesh({ line: map([0, 255, 0, 255]) }),
          mesh(alternate),
          mesh({ ...alternate, liquid }),
          mesh({}, { albedo: cut, clothingCoverage: { ...coverage, mask } }),
          // With the normals facing the camera, the shell wins the depth
          // test. On the tilted surface the first pixel still sees the fill.
          mesh({}, {}, true),
          mesh({}, {}, true, true),
          mesh(
            {},
            {
              clothingCoverage: { ...coverage, mask: { ...map([0, 0, 0, 255]), maxAnisotropy: 1 } },
            },
            true,
            true,
          ),
        ]
        // Reverse the normals as well as the winding to put the shell behind the fill.
        meshes.push({ ...mesh({}, {}, true), normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1) })
        const create = (meshes: MakerMesh[]) =>
          createMakerRenderer(d, 'rgba32float', meshes, undefined, undefined, env)
        const renderer = await create(meshes)
        const target = d.createTexture({
          size: [8, 1],
          format: 'rgba32float',
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        })
        const shadow = d.createTexture({
          size: [8, 1],
          format: 'r8unorm',
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        })
        d.queue.writeTexture(
          { texture: shadow },
          Uint8Array.of(0, 128, 255, 255, 0, 0, 0, 0),
          { bytesPerRow: 8 },
          [8, 1],
        )
        const read = d.createBuffer({
          size: 256,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        })
        const light: MakerDirectLight = { toLight: [0, 0, -1], color: [1, 1, 1] }
        const frames: number[][] = []
        for (const slot of meshes.keys()) {
          const hidden = new Set(meshes.keys())
          hidden.delete(slot)
          const camera = clip.slice()
          if (slot === 9 || slot === 10) {
            camera[0] = camera[5] = 128
            camera[12] = camera[13] = -64
          }
          renderer.draw(
            target,
            camera,
            world,
            undefined,
            undefined,
            hidden,
            undefined,
            undefined,
            slot === 5 || slot === 6 ? null : light,
            {
              position: [0.5, 0.5, -1],
              initialLight: [0, 1, 0],
              ...(slot < 2 && { screenShadow: shadow }),
            },
          )
          const enc = d.createCommandEncoder()
          enc.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: 256 }, [8, 1])
          d.queue.submit([enc.finish()])
          await read.mapAsync(GPUMapMode.READ)
          frames.push(Array.from(new Float32Array(read.getMappedRange(), 0, 32)))
          read.unmap()
        }
        renderer.destroy()
        const dye = { color: [1, 0, 0, 1], patternColor: unit, scale: [1, 1] } as const
        const source: MakerGarmentSource = {
          kind: 'garment',
          width: 8,
          height: 1,
          main: map([255, 255, 255, 255]),
          mask: map([255, 0, 0, 255]),
          dyes: [dye, dye, dye],
        }
        const painted = mesh({ base: source })
        const { albedo: finished, ...surface } = painted.surfaces[0]!
        const live = await create([{ ...painted, surfaces: [surface] }, mesh()])
        const depth = d.createTexture({
          size: [8, 1],
          format: 'depth32float',
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        })
        const hidden = new Set([1])
        const repaints: number[][] = []
        async function repaint() {
          live.drawShadows(
            {
              depth,
              loadOp: 'clear',
              views: [{ clip, rect: [0, 0, 8, 1], bias: 0, nearClamp: 0 }],
            },
            world,
            undefined,
            hidden,
          )
          live.draw(
            target,
            clip,
            world,
            undefined,
            undefined,
            hidden,
            undefined,
            undefined,
            light,
            { position: [0.5, 0.5, -1], initialLight: [0, 1, 0] },
          )
          const enc = d.createCommandEncoder()
          enc.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: 256 }, [8, 1])
          enc.copyTextureToBuffer(
            { texture: depth, aspect: 'depth-only' },
            { buffer: read, offset: 128, bytesPerRow: 256 },
            [8, 1],
          )
          d.queue.submit([enc.finish()])
          await read.mapAsync(GPUMapMode.READ)
          repaints.push(Array.from(new Float32Array(read.getMappedRange(), 0, 40)))
          read.unmap()
        }
        await repaint()
        live.updateGarment(0, { ...source, dyes: [{ ...dye, color: [0, 1, 0, 1] }, dye, dye] })
        await repaint()
        live.updateGarment(0, { ...source, main: map([255, 255, 255, 128]) })
        await repaint()
        const failures = []
        for (const attempt of [
          () => live.updateGarment(0, source, 1),
          () => live.updateGarment(1, source),
          () => live.updateGarment(0, { ...source, width: 4 }),
        ]) {
          try {
            attempt()
          } catch (e) {
            failures.push(String(e))
          }
        }
        await repaint()
        live.updateGarment(0, source)
        await repaint()
        live.destroy()
        try {
          live.updateGarment(0, source)
        } catch (e) {
          failures.push(String(e))
        }
        depth.destroy()
        const errors = []
        const noBasis = mesh()
        const { basis: removed, ...withoutBasis } = noBasis
        for (const invalid of [
          withoutBasis,
          mesh(
            {},
            { clothingCoverage: { kind: 'emblem', castShadows: false, receiveShadows: true } },
          ),
          mesh({ normal: map([0, 128, 255, 128], true) }),
          mesh({ detailRamp: NaN }),
          mesh({ liquid: { ...liquid, normal: map([0, 128, 255, 128], true) } }),
          painted,
        ]) {
          try {
            const bad = await create([invalid])
            bad.destroy()
          } catch (e) {
            errors.push(String(e))
          }
        }
        return {
          frames,
          errors,
          repaints,
          failures,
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
    expect(result.errors).toEqual(
      [
        'garment inputs',
        'garment inputs',
        'garment maps',
        'Non-finite garment material',
        'garment maps',
        'garment inputs',
      ].map((x) => expect.stringContaining(x)),
    )
    const base = [0.6, 0.2, 0.4],
      shade = [0.48, 0.04, 0.2]
    const lit = (values: number[]) => [...values, 1]
    const line = shade.map((v, i) => v * 0.5 + (base[i]! - v * 0.5) * 0.188)
    const blank = [0, 0, 0, 0]
    expect(result.failures).toEqual(
      [
        'Missing Maker garment base',
        'Missing Maker garment base',
        'Incompatible Maker garment base target',
        'Inactive Maker renderer',
      ].map((x) => expect.stringContaining(x)),
    )
    const paintedRed = [1, 0, 0, 1],
      paintedGreen = [0, 1, 0, 1]
    expect(result.repaints).toHaveLength(5)
    for (const [j, pixel] of [paintedRed, paintedGreen, blank, blank, paintedRed].entries()) {
      const sample = result.repaints[j]!
      const expected = [
        ...Array.from({ length: 8 }, () => pixel).flat(),
        ...Array(8).fill(pixel === blank ? 1 : 0.5),
      ]
      const delta = sample.map((v, i) => Math.abs(v - expected[i]!))
      expect(Math.max(...delta), 'repaint ' + j).toBeLessThan(1e-6)
    }
    const solid = (values: number[]) => Array.from({ length: 8 }, () => lit(values))
    const expected = [
      [0, 128, 255, 255, 0, 0, 0, 0].map((a) =>
        lit(shade.map((v, i) => v + ((base[i]! - v) * a) / 255)),
      ),
      solid(base),
      solid(shade),
      solid([0.7024, 0.2832, 0.464]),
      solid(line),
      solid(shade.map((v) => 0.4 * v)),
      solid(shade.map((v) => 0.08 * v)),
      [blank, lit(base), blank, blank, blank, blank, lit(base), lit(base)],
      Array.from({ length: 8 }, () => [0.096, 0.02, 0.04, 0]),
      [lit(shade.map((v) => 0.66 * v)), ...Array.from({ length: 7 }, () => [0.096, 0.02, 0.04, 0])],
      Array.from({ length: 8 }, () => blank),
      solid(base.map((v) => 0.66 * v)),
    ]
    expect(result.frames).toHaveLength(expected.length)
    for (const [j, frame] of result.frames.entries()) {
      const reference = expected[j]!.flat()
      const errors = frame.map((v, i) => {
        const value = i % 4 === 3 ? v : v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
        return Math.abs(value - reference[i]!)
      })
      expect(Math.max(...errors), 'frame ' + j).toBeLessThan(0.003)
    }
  })
}
