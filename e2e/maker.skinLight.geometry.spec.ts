import { expect, test } from '@playwright/test'
import type { MakerMesh, MakerScene } from '../src/gpu/maker'
import type { MakerSkinMaterial } from '../src/scene/makerSkin'
import type { MakerFaceBase } from '../src/scene/makerSkinBase'
import type { Point } from '../src/scene/camera'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test(
    'composites and lights Maker skin, including the first shell on ' + level,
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
          const scaleOffset = [1, 1, 0, 0] as const
          function map(...bytes: number[]) {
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
          const red = map(255, 0, 0, 255)
          const green = map(0, 255, 0, 255)
          const blue = map(0, 0, 255, 255)
          const split = map(255, 0, 0, 255, 0, 0, 255, 255)
          const ramp = map(0, 0, 0, 255, 255, 0, 0, 255).image
          const base = map(204, 102, 102, 0).image
          const white = [1, 1, 1, 1] as const
          const paint = { ...split, color: white }
          const uv = (x: number) => Float32Array.of(x, 0.5, x, 0.5, x, 0.5)
          const skin: MakerSkinMaterial = {
            uv2: uv(1),
            uv3: uv(0),
            eyeMakeup: false,
            receiveShadows: true,
            overlays: [undefined, undefined, undefined],
            firstSize: 0.5,
            resizeFirst: 0,
            firstMask: 0,
            firstGloss: 0,
            detailScale: 0,
            shadowExtend: 0,
            lineStrength: 0,
            specular: [0, 1, 0, 1],
            specularHeight: 1,
            specularPower: 0,
            nailPower: 0,
            directSpecular: 0,
            rimPower: 0,
            rimIntensity: 0,
          }
          function part(
            changes: Partial<MakerSkinMaterial> = {},
            back = false,
            cut = false,
          ): MakerMesh {
            const normals = Float32Array.from(Array(3).fill([0, 0, -1]).flat())
            return {
              name: 'skin',
              bones: [0],
              inverseBind: clip,
              uv: uv(0.5),
              normals,
              basis: {
                normals: 'linear',
                tangents: Float32Array.from(Array(3).fill([1, 0, 0, -1]).flat()),
              },
              joints: new Int32Array(12),
              weights: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
              positions: Float32Array.of(-1, -1, 0.5, -1, 3, 0.5, 3, -1, 0.5),
              surfaces: [
                {
                  queue: 2350,
                  tint: white,
                  scaleOffset,
                  ...(!changes.base && { albedo: base }),
                  indices: back ? Uint32Array.of(0, 2, 1) : Uint32Array.of(0, 1, 2),
                  skin: { ...skin, ...changes },
                  skinCoverage: {
                    castShadows: true,
                    channels: [1, 1],
                    ...(cut && { mask: { ...red, maxAnisotropy: 1 } }),
                  },
                },
              ],
            }
          }
          const makeup: Partial<MakerSkinMaterial> = {
            uv4: uv(1),
            eyeMakeup: true,
            overlays: [undefined, undefined, paint],
          }
          const meshes = [
            part(),
            part({ receiveShadows: false }),
            part({}, true),
            part({}, true, true),
            part({ overlays: [paint, undefined, undefined] }),
            part({ overlays: [paint, undefined, undefined], colors: new Uint8Array(12) }),
            part({
              overlays: [undefined, paint, undefined],
              uv3: uv(1),
              colors: new Uint8Array(12),
            }),
            part({ overlays: [undefined, undefined, paint] }),
            part(makeup),
            part({ ...makeup, eyeMakeup: false }),
            part({
              overlays: [
                { ...blue, color: [1, 1, 0.5, 1] },
                { ...green, color: [1, 0.8, 1, 0.5] },
                { ...red, color: [1, 1, 1, 0.25] },
              ],
            }),
            part({ line: green, lineStrength: 1 }),
            part({ detail: green, shadowExtend: 0.5 }),
            part({ detail: map(255, 0, 0, 0), nailPower: 0.25 }),
            part({ specularPower: 0.5, directSpecular: 1 }),
            part({ normal: map(0, 127, 0, 255) }),
            part({
              liquid: {
                regions: red,
                color: red,
                normal: map(0, 127, 0, 127),
                tiling: [0, 0, 1, 1],
                amounts: [1, 0, 0, 0, 0],
              },
            }),
            part({ normalMask: blue }),
            part({ overlays: [{ ...green, color: white }, undefined, undefined], firstMask: 1 }),
          ]
          const recipe: MakerFaceBase = {
            kind: 'face',
            main: map(255, 255, 255, 0),
            mask: red,
            size: 2,
            paints: [undefined, undefined],
            primary: [1, 0, 0, 1],
            secondary: white,
          }
          // Reusing a mesh description must still leave each slot independently editable.
          const painted = part({ base: recipe })
          const faceSlot = meshes.length
          meshes.push(painted, painted)
          const detailSlot = meshes.length
          const detail = part({ line: blue, shadowExtend: 0.5 })
          meshes.push(detail, detail)
          const specialSlot = meshes.length
          meshes.push({
            ...part(),
            name: 'effect',
            surfaces: [
              {
                queue: 3100,
                tint: white,
                scaleOffset,
                layer: 'special',
                indices: Uint32Array.of(0, 1, 2),
              },
            ],
          })
          const camera: MakerScene = { position: [0, 0, -1] }
          const effect = {
            seconds: 0,
            selection: {
              hidden: new Set<number>(),
              animated: false,
              specialSlot,
              pattern: {
                id: 9,
                morph: 0,
                showBase: true,
                showIris: true,
                special: {
                  slot: 0,
                  texture: { name: 'effect', archive: 'test' },
                  tiles: [1, 1, 1],
                  sway: 0,
                  angleSpeed: 0,
                  sizeSpeed: 0,
                  sizeWidth: 0,
                },
              },
            },
          }
          const environment = {
            ambientShadow: [0, 0, 0, 0],
            rampST: scaleOffset,
            rampAnisotropy: 1,
            ramp,
            skin: {
              quality: 'disabled',
              lineWidth: 0.5,
              line: [0.5, 1, 0.25, 0.5],
              faceNormal: 0,
              faceShadow: 0.75,
            },
          } as const
          const format = 'rgba32float'
          const renderer = await createMakerRenderer(
            d,
            format,
            meshes,
            undefined,
            new Map([['effect', red.image]]),
            environment,
          )
          const target = d.createTexture({
            size: [1, 1],
            format,
            usage: GPUTextureUsage.COPY_SRC | GPUTextureUsage.RENDER_ATTACHMENT,
          })
          const mask = d.createTexture({
            size: [1, 1],
            format: 'r8unorm',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          })
          const staging = d.createBuffer({
            size: 16,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
          })
          const front: Point = [0, 0, -1],
            back: Point = [0, 0, 1]
          async function read(
            slot: number,
            shadow?: number,
            toLight: Point = front,
            special = false,
            initialLight?: Point,
          ) {
            const hidden = new Set(meshes.keys())
            hidden.delete(slot)
            if (shadow !== undefined)
              d.queue.writeTexture({ texture: mask }, Uint8Array.of(shadow), {}, [1, 1])
            renderer.draw(
              target,
              clip,
              world,
              undefined,
              undefined,
              hidden,
              special ? effect : undefined,
              undefined,
              { toLight, color: [1, 1, 1] },
              {
                ...camera,
                ...(initialLight && { initialLight }),
                ...(shadow !== undefined && { screenShadow: mask }),
              },
            )
            const enc = d.createCommandEncoder()
            enc.copyTextureToBuffer({ texture: target }, { buffer: staging }, [1, 1])
            d.queue.submit([enc.finish()])
            await staging.mapAsync(GPUMapMode.READ)
            const px = [...new Float32Array(staging.getMappedRange())]
            staging.unmap()
            return px.map((v, i) =>
              i === 3 ? v : v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4,
            )
          }
          const frames = [
            await read(0),
            await read(0, 0),
            await read(0, 191),
            await read(1, 0),
            await read(0),
            await read(0, undefined, back),
            await read(2, undefined, front, false, [0, 1, 0]),
            await read(2),
            await read(3),
            await read(4),
            await read(5),
            await read(6),
            await read(7),
            await read(8),
            await read(8, undefined, front, true),
            await read(9, undefined, front, true),
            await read(8),
            await read(10),
            await read(11),
            await read(12),
            await read(13),
            await read(14),
            await read(15),
            await read(16, undefined, back),
            await read(17, 0),
            await read(18),
          ]
          frames.push(await read(faceSlot))
          renderer.updateSkin(faceSlot, { ...recipe, primary: [0, 1, 0, 1] })
          frames.push(await read(faceSlot), await read(faceSlot + 1))
          renderer.updateSkin(faceSlot, recipe)
          frames.push(await read(faceSlot))
          const neutral = { specularPower: 0, detailScale: 0, lineStrength: 0 }
          renderer.updateSkinLighting(11, neutral)
          renderer.updateSkinLighting(14, neutral)
          renderer.updateSkinLighting(detailSlot, { ...neutral, detailScale: 1 })
          frames.push(
            await read(11),
            await read(14),
            await read(detailSlot),
            await read(detailSlot + 1),
          )
          renderer.updateSkinLighting(11, { ...neutral, lineStrength: 1 })
          renderer.updateSkinLighting(14, { ...neutral, specularPower: 0.5 })
          renderer.updateSkinLighting(detailSlot, neutral)
          frames.push(await read(11), await read(14), await read(detailSlot))
          const failures: string[] = []
          const incomplete = { ...part() }
          delete incomplete.basis
          for (const candidate of [
            incomplete,
            part({ normal: { ...red, image: { ...red.image, srgb: true } } }),
            part({ firstMask: Infinity }),
          ]) {
            try {
              const r = await createMakerRenderer(
                d,
                format,
                [candidate],
                undefined,
                undefined,
                environment,
              )
              r.destroy()
            } catch (e) {
              failures.push(String(e))
            }
          }
          for (const [slot, index] of [
            [0, 0],
            [faceSlot, 1],
          ] as const) {
            try {
              renderer.updateSkin(slot, recipe, index)
            } catch (e) {
              failures.push(String(e))
            }
          }
          const responseFailures: string[] = []
          for (const action of [
            () => renderer.updateSkinLighting(specialSlot, neutral),
            () => renderer.updateSkinLighting(14, neutral, 1),
            () => renderer.updateSkinLighting(14, { ...neutral, detailScale: NaN }),
            () => {
              renderer.destroy()
              renderer.updateSkinLighting(14, neutral)
            },
          ]) {
            try {
              action()
            } catch (e) {
              responseFailures.push(String(e))
            }
          }
          try {
            renderer.updateSkin(faceSlot, recipe)
          } catch (e) {
            failures.push(String(e))
          }
          return {
            frames,
            failures,
            responseFailures,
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
      expect(result.failures[0]).toContain('skin inputs')
      expect(result.failures[1]).toContain('skin maps')
      expect(result.failures[2]).toContain('skin material')
      expect(result.failures[3]).toContain('Missing Maker skin base')
      expect(result.failures[4]).toContain('Missing Maker skin base')
      expect(result.failures[5]).toContain('Inactive Maker renderer')
      expect(result.responseFailures).toEqual([
        expect.stringContaining('Missing Maker skin lighting'),
        expect.stringContaining('Missing Maker skin lighting'),
        expect.stringContaining('Non-finite skin response'),
        expect.stringContaining('Inactive Maker renderer'),
      ])
      // Half saturation and a red hue give shadow factors of 0.8 and 0.206.
      const color = (band = 1) => [
        0.8 * (0.8 + 0.2 * band),
        0.4 * (0.206 + 0.794 * band),
        0.4 * (0.206 + 0.794 * band),
        1,
      ]
      const lit = color(),
        shade = color(0)
      const ink = [0.32, 0.0824, 0.0206, 0]
      const red = [1, 0, 0, 1],
        blue = [0, 0, 1, 1]
      const expected = [
        lit,
        shade,
        color(127 / 255),
        lit,
        lit,
        shade,
        [0.128, 0.0824, 0.00824, 0],
        ink,
        [0, 0, 0, 0],
        blue,
        red,
        red,
        red,
        blue,
        lit,
        blue,
        blue,
        [0.25, 0.3, 0.1875, 1],
        [0.608, 0.27296, 0.24824, 1],
        color(0.4).map((v, i) => (i === 3 ? 1 : (v * v) / lit[i]!)),
        [0.8, 0.65, 0.4, 1],
        [0.8, 0.4 + 0.5 * (1 - 2 / 255 ** 2) ** 64, 0.4, 1],
        shade,
        [0.85 * 0.925, 0.85 * 0.9, 0.85 * 0.85, 1],
        color(0.75),
        [0, 0, 0, 1],
        red,
        [0, 1, 0, 1],
        red,
        red,
        lit,
        lit,
        color(0.4).map((v, i) => (i === 3 ? 1 : (v * v) / lit[i]!)),
        lit,
        [0.608, 0.27296, 0.24824, 1],
        [0.8, 0.4 + 0.5 * (1 - 2 / 255 ** 2) ** 64, 0.4, 1],
        lit,
      ]
      expect(result.frames).toHaveLength(expected.length)
      for (const [i, row] of result.frames.entries())
        for (const [k, v] of row.entries()) {
          expect(
            Math.abs(v - expected[i]![k]!),
            'frame ' + i + ', channel ' + k + ' got ' + v,
          ).toBeLessThan(0.003)
        }
    },
  )
}
