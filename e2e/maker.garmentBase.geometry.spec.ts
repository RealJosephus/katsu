import { expect, test } from '@playwright/test'
import type { MakerGarmentDye, MakerGarmentSource } from '../src/scene/makerGarmentBase'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test(
    'paints patterned garments and preserves rectangular mip tails on ' + level,
    async ({ page }) => {
      await openRuntime(page)
      const result = await page.evaluate(async (level) => {
        const adapter = await navigator.gpu?.requestAdapter({ featureLevel: level })
        if (!adapter) return null
        const device = await adapter.requestDevice()
        device.pushErrorScope('validation')
        try {
          const path = '/gpu/makerGarmentBase.js'
          const { createGarmentPainter }: typeof import('../src/gpu/makerGarmentBase') =
            await import(path)
          const prepare = await createGarmentPainter(device)
          const red = [1, 0, 0, 1] as const
          const green = [0, 1, 0, 1] as const
          const blue = [0, 0, 1, 1] as const
          const white = [1, 1, 1, 1] as const
          const black = [0, 0, 0, 1] as const
          function map(width: number, ...colors: (readonly number[])[]) {
            return {
              scaleOffset: [1, 1, 0, 0] as const,
              image: {
                width,
                height: colors.length / width,
                format: 'rgba8' as const,
                repeat: true,
                srgb: false,
                pixels: Uint8Array.from(colors.flat(), (v) => Math.round(v * 255)),
              },
            }
          }
          const dye = (color: MakerGarmentDye['color']): MakerGarmentDye => ({
            color,
            patternColor: black,
            scale: [1, 1],
          })
          const main = map(1, white)
          const base: MakerGarmentSource = {
            kind: 'garment',
            width: 4,
            height: 2,
            main,
            mask: map(4, red, green, blue, black, [1, 1, 0, 1], [0, 1, 1, 1], [1, 0, 1, 1], white),
            dyes: [dye(red), dye(green), dye(blue)],
          }
          const buf = device.createBuffer({
            size: 1024,
            usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
          })
          async function pixels(texture: GPUTexture, mipLevel = 0) {
            const width = Math.max(1, texture.width >> mipLevel)
            const height = Math.max(1, texture.height >> mipLevel)
            const encoder = device.createCommandEncoder()
            encoder.copyTextureToBuffer({ texture, mipLevel }, { buffer: buf, bytesPerRow: 256 }, [
              width,
              height,
            ])
            device.queue.submit([encoder.finish()])
            await buf.mapAsync(GPUMapMode.READ)
            const raw = new Uint8Array(buf.getMappedRange())
            const frame = Array.from({ length: height }, (_, y) =>
              Array.from(raw.subarray(y * 256, y * 256 + width * 4)),
            ).flat()
            buf.unmap()
            return frame
          }
          const target = prepare(base, 'disabled')
          const texture = target.texture
          const frames = []
          for (let i = 0; i < texture.mipLevelCount; i++) frames.push(await pixels(texture, i))
          const pattern = map(4, black, black, red, red)
          const first = { ...dye(red), pattern, patternColor: blue }
          const zones = map(1, red)
          function paint(layer: MakerGarmentDye) {
            target.update({ ...base, mask: zones, dyes: [layer, dye(green), dye(blue)] })
            return pixels(texture)
          }
          frames.push(await paint(first))
          frames.push(await paint({ ...first, scale: [15 / 19, 1] }))
          frames.push(
            await paint({ ...first, pattern: { ...pattern, scaleOffset: [-1, 1, 1, 0] } }),
          )
          frames.push(await paint({ ...first, patternColor: [0, 0, 1, 0.5] }))
          target.update({ ...base, main: map(1, [1, 1, 1, 0.5]), mask: zones })
          frames.push(await pixels(texture))
          const errors = []
          for (const attempt of [
            () => prepare({ ...base, height: 3 }, 'disabled'),
            () => prepare({ ...base, width: 0 }, 'disabled'),
            () => target.update({ ...base, width: 2 }),
            () => target.update({ ...base, height: 4 }),
            () => target.update({ ...base, dyes: [{ ...first, scale: [NaN, 1] }, first, first] }),
            () =>
              target.update({
                ...base,
                main: map(1, black),
                mask: { ...zones, image: { ...zones.image, width: 2 } },
              }),
          ]) {
            try {
              attempt()
            } catch (e) {
              errors.push(String(e))
            }
          }
          frames.push(await pixels(texture))
          target.update(base)
          frames.push(await pixels(texture))
          target.destroy()
          try {
            target.update(base)
          } catch (e) {
            errors.push(String(e))
          }
          const vertical = prepare(
            {
              ...base,
              width: 1,
              height: 4,
              mask: map(1, green),
              dyes: [
                dye(blue),
                {
                  ...dye(green),
                  patternColor: red,
                  scale: [1, 15 / 19],
                  pattern: map(1, black, black, red, red),
                },
                dye(red),
              ],
            },
            'enabled',
          )
          for (let i = 0; i < vertical.texture.mipLevelCount; i++)
            frames.push(await pixels(vertical.texture, i))
          vertical.destroy()
          buf.destroy()
          return { frames, errors, validation: (await device.popErrorScope())?.message }
        } finally {
          device.destroy()
        }
      }, level)
      if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
      test.skip(!result, 'No WebGPU adapter on this host')
      if (!result) return
      expect(result.validation).toBeUndefined()
      expect(result.errors).toEqual(
        [
          'Invalid Maker garment base target',
          'Invalid Maker garment base target',
          'Incompatible Maker garment base target',
          'Incompatible Maker garment base target',
          'garment base parameters',
          'Invalid Maker texture extent',
          'Inactive Maker garment base',
        ].map((s) => expect.stringContaining(s)),
      )
      const red = [255, 0, 0, 255],
        green = [0, 255, 0, 255],
        blue = [0, 0, 255, 255],
        white = [255, 255, 255, 255]
      const mixed = [188, 0, 188, 255]
      const initial = [red, green, blue, white, green, blue, blue, blue]
      const repeat = (...row: number[][]) => [...row, ...row]
      const partial = Array.from({ length: 8 }, () => [188, 0, 0, 64])
      const expected = [
        initial,
        [
          [64, 128, 64, 255],
          [64, 64, 255, 255],
        ],
        [[64, 96, 160, 255]],
        repeat(blue, blue, red, red),
        repeat(red, red, blue, blue),
        repeat(red, red, blue, blue),
        repeat(mixed, mixed, red, red),
        partial,
        partial,
        initial,
        [green, green, red, red],
        [
          [0, 255, 0, 255],
          [255, 0, 0, 255],
        ],
        [[128, 128, 0, 255]],
      ]
      expect(result.frames).toHaveLength(expected.length)
      for (const [i, frame] of result.frames.entries()) {
        const values = expected[i]!.flat()
        expect(frame).toHaveLength(values.length)
        for (const [a, byte] of frame.entries()) {
          const tolerance = values[a] === 188 || i === 1 || i === 2 || i === 12 ? 1 : 0
          expect(Math.abs(byte - values[a]!), 'frame ' + i + ', byte ' + a).toBeLessThanOrEqual(
            tolerance,
          )
        }
      }
    },
  )
}
