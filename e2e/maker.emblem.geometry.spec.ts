import { expect, test } from '@playwright/test'
import type { MakerMesh } from '../src/gpu/maker'
import type { MakerDirectLight } from '../src/scene/makerEyeLight'
import type { MakerEnvironment } from '../src/scene/makerHair'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test(
    'lights Maker emblems with their independent shadow control on ' + level,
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
          const id = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)
          const world = [Float64Array.from(id)]
          const clip = Float32Array.of(2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, -1, -1, 0, 1)
          const unit = [1, 1, 0, 0] as const
          function image(bytes: number[]) {
            return {
              width: bytes.length / 4,
              height: 1,
              format: 'rgba8' as const,
              srgb: false,
              repeat: false,
              pixels: Uint8Array.from(bytes),
            }
          }
          const albedo = image([25, 26, 127, 255].flatMap((a) => [153, 51, 102, a]))
          const env: MakerEnvironment = {
            ambientShadow: [1, 1, 1, 1],
            ramp: image([0, 0, 0, 255, 255, 0, 0, 255]),
            rampST: unit,
            rampAnisotropy: 1,
          }
          function mesh(receiveShadows: boolean, back = false): MakerMesh {
            return {
              name: 'emblem',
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
                  indices: back ? Uint32Array.of(0, 2, 1) : Uint32Array.of(0, 1, 2),
                  scaleOffset: unit,
                  tint: [0, 0, 0, 0],
                  albedo,
                  clothingCoverage: { kind: 'emblem', castShadows: false, receiveShadows },
                },
              ],
            }
          }
          const meshes = [mesh(true), mesh(false), mesh(true, true)]
          const target = d.createTexture({
            size: [4, 1],
            format: 'rgba32float',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
          })
          const shadow = d.createTexture({
            size: [4, 1],
            format: 'r8unorm',
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
          })
          d.queue.writeTexture(
            { texture: shadow },
            Uint8Array.of(255, 0, 128, 255),
            { bytesPerRow: 4 },
            [4, 1],
          )
          const read = d.createBuffer({
            size: 256,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          })
          const front: MakerDirectLight = { toLight: [0, 0, -1], color: [1, 1, 1] }
          const away: MakerDirectLight = { ...front, toLight: [0, 0, 1] }
          const frames: number[][] = []
          const create = (settings: MakerEnvironment) =>
            createMakerRenderer(d, 'rgba32float', meshes, undefined, undefined, settings)
          async function draw(
            renderer: Awaited<ReturnType<typeof create>>,
            slot: number,
            light: MakerDirectLight | null,
            mask = false,
          ) {
            const hidden = new Set(meshes.keys())
            hidden.delete(slot)
            renderer.draw(
              target,
              clip,
              world,
              undefined,
              undefined,
              hidden,
              undefined,
              undefined,
              light,
              { position: [0, 0, -1], ...(mask && { screenShadow: shadow }) },
            )
            const enc = d.createCommandEncoder()
            enc.copyTextureToBuffer({ texture: target }, { buffer: read, bytesPerRow: 256 }, [4, 1])
            d.queue.submit([enc.finish()])
            await read.mapAsync(GPUMapMode.READ)
            frames.push(Array.from(new Float32Array(read.getMappedRange(), 0, 16)))
            read.unmap()
          }
          const base = await create(env)
          await draw(base, 0, away)
          await draw(base, 0, front, true)
          await draw(base, 0, front)
          await draw(base, 1, front, true)
          await draw(base, 2, front)
          base.destroy()
          const dark = await create({ ...env, emblemShadow: [0.9, 0.12, 0.15, -0.5] })
          await draw(dark, 0, away)
          dark.destroy()
          const pale = await create({ ...env, emblemShadow: [0.8, 0.3, 0.6, 0.25] })
          await draw(pale, 0, null)
          pale.destroy()
          let invalid = ''
          try {
            const renderer = await create({ ...env, emblemShadow: [NaN, 0, 0, 0] })
            renderer.destroy()
          } catch (e) {
            invalid = String(e)
          }
          return { frames, invalid, validation: (await d.popErrorScope())?.message }
        } finally {
          d.destroy()
        }
      }, level)
      if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
      test.skip(!result, 'No WebGPU adapter on this host')
      if (!result) return
      expect(result.validation).toBeUndefined()
      expect(result.invalid).toContain('Invalid Maker ambient shadow')
      const plain = [0.6, 0.2, 0.4]
      const dim = [0.36, 1 / 75, 2 / 15]
      const clear = [0, 0, 0, 0]
      const visible = (rgb: number[]) => [
        ...clear,
        ...Array(3)
          .fill([...rgb, 1])
          .flat(),
      ]
      const mixed = dim.map((v, i) => v + ((plain[i]! - v) * 128) / 255)
      const expected = [
        visible(dim),
        [...clear, ...dim, 1, ...mixed, 1, ...plain, 1],
        visible(plain),
        visible(plain),
        Array(16).fill(0),
        visible([0.468, 0.024533333, 0.153333333]),
        visible([0.4512, 0.0408, 0.192]),
      ]
      expect(result.frames).toHaveLength(expected.length)
      for (const [j, frame] of result.frames.entries()) {
        const errors = frame.map((v, i) => {
          const value = i % 4 === 3 ? v : v < 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
          return Math.abs(value - expected[j]![i]!)
        })
        expect(Math.max(...errors), 'frame ' + j).toBeLessThan(0.003)
      }
    },
  )
}
