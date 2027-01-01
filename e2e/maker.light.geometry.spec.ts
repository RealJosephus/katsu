import { expect, test } from '@playwright/test'
import type { MakerMesh } from '../src/gpu/maker'
import type { MakerDirectLight } from '../src/scene/makerEyeLight'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test('lights Maker eyes and iris layers in linear space on ' + level, async ({ page }) => {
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
        const pixel = (r: number, g: number, b: number) => ({
          width: 1,
          height: 1,
          srgb: false,
          repeat: false,
          format: 'rgba8' as const,
          pixels: Uint8Array.of(r, g, b, 255),
        })
        const scaleOffset = [1, 1, 0, 0] as const
        const white = [1, 1, 1, 1] as const
        const surface = {
          indices: Uint32Array.of(0, 1, 2),
          layer: 'brow',
          queue: 2900,
          albedo: pixel(255, 255, 255),
          tint: white,
          shadowColor: [0.5, 0.5, 0.5],
          scaleOffset,
        } as const
        const plane: MakerMesh = {
          name: 'plane',
          bones: [0],
          inverseBind: identity,
          positions: Float32Array.of(-1, -1, 0.5, -1, 3, 0.5, 3, -1, 0.5),
          normals: Float32Array.of(0, 0, -1, 0, 0, -1, 0, 0, -1),
          uv: Float32Array.of(0, 0, 0, 2, 2, 0),
          weights: Float32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
          joints: new Int32Array(12),
          surfaces: [surface],
        }
        const canvas = new OffscreenCanvas(1, 1)
        canvas.getContext('2d')!.fillRect(0, 0, 1, 1)
        const map = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())
        const iris = {
          tangents: Float32Array.of(1, 0, 0, -1, 1, 0, 0, -1, 1, 0, 0, -1),
          rotation: 0,
          expressionST: scaleOffset,
          expressionStrength: 0.5,
          upper: { map, scaleOffset, color: [0, 0, 1, 1] },
          lower: { map, scaleOffset, color: [0, 0, 0, 0] },
        } as const
        // Uniform, visibly different levels distinguish implicit LOD selection
        // from sampling the base image or rebuilding the lower resolutions.
        const nose = {
          ...pixel(0, 0, 0),
          width: 4,
          height: 4,
          mipCount: 3,
          pixels: Uint8Array.from([
            ...Array(16).fill([0, 0, 0, 255]).flat(),
            ...Array(4).fill([255, 255, 0, 255]).flat(),
            0,
            0,
            0,
            128,
          ]),
        }
        const source = {
          kind: 'iris',
          main: pixel(255, 0, 0),
          gradient: { ...pixel(255, 0, 0), srgb: true },
          primary: [1, 0, 0, 1],
          secondary: [0, 1, 0, 0],
          offset: 0,
          scale: 0.5,
          blend: 0,
        } as const
        const highlight = {
          ...pixel(0, 0, 0),
          srgb: true,
          height: 2,
          pixels: Uint8Array.of(0, 0, 0, 0, 0, 0, 0, 255),
        }
        // Only slot one is weighted. Its quarter turns cancel. Using the
        // first bind or pose for the tangent moves the mark off the red texel.
        const turn = Float32Array.of(0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
        const rigid: MakerMesh = {
          ...plane,
          bones: [0, 1],
          inverseBind: Float32Array.of(...identity, ...turn),
          joints: Int32Array.of(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0),
          surfaces: [{ ...surface, layer: 'iris' }],
          iris: {
            ...iris,
            expressionST: [16, 0, -8, 0],
            expressionStrength: 1,
            highlightStrength: 0,
          },
        }
        // Magnify the small vertical displacement at the right edge. The
        // blue highlight must keep sampling the transparent texel.
        const baseST = [1, 8, 0, -3.5] as const
        const highST = [0, 8, 0, -3.75] as const
        const tilted: MakerMesh = {
          ...plane,
          uv: Float32Array.of(1, 0.5, 1, 0.5, 1, 0.5),
          surfaces: [
            {
              ...surface,
              layer: 'iris',
              scaleOffset: baseST,
              albedo: { ...highlight, pixels: Uint8Array.of(255, 0, 0, 255, 0, 255, 0, 255) },
            },
          ],
          iris: {
            ...iris,
            rotation: 0.02,
            upper: { ...iris.upper, map: highlight, scaleOffset: highST },
          },
        }
        const parts: MakerMesh[] = [
          plane,
          ...[0, 0.25].map((highlightStrength): MakerMesh => ({
            ...plane,
            surfaces: [{ ...surface, layer: 'iris' }],
            iris: { ...iris, highlightStrength },
          })),
          { ...plane, surfaces: [{ ...surface, maxAnisotropy: 8 }] },
          {
            ...plane,
            surfaces: [{ ...surface, layer: 'iris', maxAnisotropy: 8 }],
            iris: { ...iris, highlightStrength: 0.25 },
          },
          ...[0.25, 0.5, 1].map((scale): MakerMesh => ({
            ...plane,
            surfaces: [
              {
                layer: 'nose',
                indices: surface.indices,
                queue: 3000,
                albedo: nose,
                tint: [0, 0, 1, 1],
                scaleOffset: [scale, scale, 0, 0],
                maxAnisotropy: 8,
              },
            ],
          })),
          ...[0.25, 0.75].map((v): MakerMesh => ({
            ...plane,
            surfaces: [
              {
                layer: 'iris',
                indices: surface.indices,
                queue: 2902,
                tint: white,
                scaleOffset,
                shadowColor: surface.shadowColor,
                maxAnisotropy: 1,
              },
            ],
            iris: {
              ...iris,
              base: { source, quality: 'enabled' },
              upper: { map: highlight, scaleOffset: [0, 0, 0.5, v], color: [0, 0, 1, 1] },
              lower: { map: highlight, scaleOffset: [0, 0, 0.5, 0.25], color: [1, 1, 1, 1] },
            },
          })),
          rigid,
          tilted,
        ]
        const environment = {
          ambientShadow: [0.25, 0.25, 0.25, 0],
          rampST: [1, 0, 0.25, 0.25],
          rampAnisotropy: 8,
          ramp: {
            ...pixel(0, 0, 0),
            width: 2,
            height: 2,
            pixels: Uint8Array.of(0, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 0, 255),
          },
        } as const
        const format = 'rgba32float'
        const marks = new Map([
          ['red', pixel(255, 0, 0)],
          [
            'stripe',
            { ...pixel(0, 0, 0), width: 2, pixels: Uint8Array.of(0, 0, 0, 0, 255, 0, 0, 255) },
          ],
        ])
        const renderer = await createMakerRenderer(
          device,
          format,
          parts,
          undefined,
          marks,
          environment,
        )
        const target = device.createTexture({
          size: [1, 1],
          format,
          usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
        })
        const staging = device.createBuffer({
          size: 16,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        })
        const world = [Float64Array.from(identity), Float64Array.from(turn)]
        world[1]![1] = -1
        world[1]![4] = 1
        async function draw(
          slot: number,
          light: MakerDirectLight | null,
          mark?: 'red' | 'stripe',
          rotation?: number,
        ) {
          const hidden = new Set(parts.keys())
          hidden.delete(slot)
          renderer.draw(
            target,
            identity,
            world,
            undefined,
            undefined,
            hidden,
            mark || rotation !== undefined
              ? {
                  selection: {
                    pattern: {
                      id: 1,
                      morph: 0,
                      showBase: true,
                      showIris: true,
                      ...(mark && { overlay: { name: mark, archive: 'test' } }),
                    },
                    animated: false,
                    hidden: new Set(),
                  },
                  seconds: 0,
                  position: mark === 'stripe' ? [-1, 0, 0.5] : [0, 0, -1],
                  ...(rotation !== undefined && {
                    pupils: new Map([
                      [slot, { rotation, base: baseST, upper: highST, lower: scaleOffset }],
                    ]),
                  }),
                }
              : undefined,
            undefined,
            light,
          )
          const encoder = device.createCommandEncoder()
          encoder.copyTextureToBuffer({ texture: target }, { buffer: staging }, [1, 1])
          device.queue.submit([encoder.finish()])
          await staging.mapAsync(GPUMapMode.READ)
          const rgba = [...new Float32Array(staging.getMappedRange())]
          staging.unmap()
          return rgba.map((c, i) =>
            i === 3 ? c : c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4,
          )
        }
        const back = { toLight: [0, 0, 1], color: [1, 1, 1] } as const
        const side = { toLight: [Math.sqrt(15), 0, -1], color: [1, 1, 1] } as const
        const bright = { toLight: [0, 0, -2], color: [2, 0.5, 1.5] } as const
        const front = { toLight: [0, 0, -1], color: [1, 1, 1] } as const
        const frames = [
          await draw(0, back),
          await draw(0, side),
          await draw(0, bright),
          await draw(0, null),
          await draw(1, side),
          await draw(1, bright),
          await draw(1, back),
          await draw(1, null),
          await draw(2, back),
          await draw(2, back, 'red'),
          await draw(2, back),
          await draw(3, side),
          await draw(4, back, 'red'),
          await draw(5, null),
          await draw(6, null),
          await draw(7, null),
          await draw(8, front),
          await draw(9, front),
        ]
        const secondary = {
          ...source,
          gradient: { ...source.gradient, pixels: Uint8Array.of(0, 255, 255, 255) },
        }
        renderer.updateIris(8, secondary)
        frames.push(await draw(8, front), await draw(9, front))
        renderer.updateIris(8, { ...source, main: pixel(64, 255, 255), blend: 1 })
        frames.push(await draw(8, front))
        renderer.updateIris(8, {
          ...secondary,
          main: pixel(192, 0, 0),
          secondary: [0, 0.5, 0, 0],
          blend: 1,
        })
        frames.push(await draw(8, front))
        renderer.updateIris(8, { ...source, primary: [1, 0, 0, 0.5] })
        frames.push(await draw(8, front))
        const errors = []
        for (const update of [
          () => renderer.updateIris(8, { ...source, blend: Infinity }),
          () => renderer.updateIris(1, source),
        ]) {
          try {
            update()
          } catch (e) {
            errors.push(String(e))
          }
        }
        frames.push(await draw(8, front))
        renderer.updateIris(8, source)
        frames.push(await draw(8, front))
        frames.push(await draw(10, front, 'stripe'))
        frames.push(
          await draw(11, front),
          await draw(11, front, undefined, -0.02),
          await draw(11, front),
        )
        const joints = rigid.joints.slice()
        joints[4] = 0
        try {
          const invalid = await createMakerRenderer(
            device,
            format,
            [{ ...rigid, joints }],
            undefined,
            marks,
            environment,
          )
          invalid.destroy()
        } catch (e) {
          errors.push(String(e))
        }
        let missing = ''
        try {
          renderer.draw(target, identity, world)
        } catch (e) {
          missing = String(e)
        }
        renderer.destroy()
        return { frames, errors, missing, error: (await device.popErrorScope())?.message }
      } finally {
        device.destroy()
      }
    }, level)
    if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
    test.skip(!result, 'No WebGPU adapter on this host')
    if (!result) return
    expect(result.error).toBeUndefined()
    expect(result.missing).toContain('directional light')
    expect(result.errors).toEqual([
      expect.stringContaining('iris parameters'),
      expect.stringContaining('Missing Maker iris'),
      expect.stringContaining('Non-rigid Maker iris'),
    ])
    // At cosine 1/4 the ramp is halfway across its first row. The iris
    // instead uses 1/4 directly, adding the two scaled layer alphas.
    const gray = (v: number) => [v, v, v, 1]
    const blue = [0.328125, 0.328125, 0.4375, 1]
    // Both the painted target and the final pass blend over transparent black.
    const translucent = [(((188 / 255 + 0.055) / 1.055) ** 2.4 * 64) / 255, 0, 0, (64 / 255) ** 2]
    const expected = [
      gray(0.25),
      gray(0.625),
      [1.6, 0.7, 1.3, 1],
      gray(0.1),
      gray(0.4375),
      [1, 0.7, 1, 1],
      gray(0.25),
      gray(0.1),
      blue,
      [0.609375, 0.3046875, 0.5078125, 1],
      blue,
      gray(0.625),
      [0.609375, 0.3046875, 0.5078125, 1],
      [0, 0, 1, 1],
      gray(1),
      [0, 0, 128 / 255, (128 / 255) ** 2],
      [1, 0, 0, 1],
      [0, 0, 1, 1],
      [0, 1, 0, 1],
      [0, 0, 1, 1],
      [1, 0, 0, 1],
      [0, 1, 0, 1],
      translucent,
      translucent,
      [1, 0, 0, 1],
      [1, 0, 0, 1],
      [1, 0, 0, 1],
      [0, 1, 0, 1],
      [1, 0, 0, 1],
    ]
    expect(result.frames).toHaveLength(expected.length)
    for (const [i, frame] of result.frames.entries()) {
      for (const [j, channel] of frame.entries())
        expect(Math.abs(channel - expected[i]![j]!)).toBeLessThan(0.003)
    }
  })
}
