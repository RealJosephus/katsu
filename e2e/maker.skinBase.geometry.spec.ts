import { expect, test } from '@playwright/test'
import type { MakerBodyBase, MakerFaceBase } from '../src/scene/makerSkinBase'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test('paints Maker skin layers and reduces encoded mip levels on ' + level, async ({ page }) => {
    await openRuntime(page)
    const result = await page.evaluate(async (level) => {
      const adapter = await navigator.gpu?.requestAdapter({ featureLevel: level })
      if (!adapter) return null
      const device = await adapter.requestDevice()
      device.pushErrorScope('validation')
      try {
        const path = '/gpu/makerSkinBase.js'
        const { createSkinPainter }: typeof import('../src/gpu/makerSkinBase') = await import(path)
        const prepare = await createSkinPainter(device)
        const scaleOffset = [1, 1, 0, 0] as const
        const white = [1, 1, 1, 1] as const
        const red = [1, 0, 0, 1] as const
        const green = [0, 1, 0, 1] as const
        const blue = [0, 0, 1, 1] as const
        const black = [0, 0, 0, 0] as const
        function map(...texels: (readonly number[])[]) {
          const size = Math.sqrt(texels.length)
          return {
            scaleOffset,
            image: {
              width: size,
              height: size,
              srgb: false,
              format: 'rgba8' as const,
              repeat: false,
              pixels: Uint8Array.from(texels.flat(), (x) => 255 * x),
            },
          }
        }
        const main = map(white)
        const face: MakerFaceBase = {
          kind: 'face',
          size: 2,
          main,
          mask: map(red, green, blue, black),
          primary: red,
          secondary: green,
          paints: [undefined, undefined],
        }
        const body: MakerBodyBase = {
          kind: 'body',
          size: 2,
          main,
          mask: face.mask!,
          primary: red,
          secondary: green,
          tan: map(white, white, black, black),
          tanColor: blue,
          nailColor: green,
          paints: [undefined, undefined],
        }
        const buf = device.createBuffer({
          size: 512,
          usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
        })
        async function pixels(texture: GPUTexture, mipLevel = 0) {
          const w = texture.width >> mipLevel
          const pass = device.createCommandEncoder()
          pass.copyTextureToBuffer({ texture, mipLevel }, { buffer: buf, bytesPerRow: 256 }, [w, w])
          device.queue.submit([pass.finish()])
          await buf.mapAsync(GPUMapMode.READ)
          const data = new Uint8Array(buf.getMappedRange())
          const colors = Array.from({ length: w * w }, (_, i) => {
            const a = Math.floor(i / w) * 256 + (i % w) * 4
            return [...data.subarray(a, a + 4)]
          })
          buf.unmap()
          return colors
        }
        const target = prepare(face, 'disabled')
        const handle = target.texture
        const frames = [await pixels(handle)]
        const adjustment = [0.5, 0.5, 0, 0] as const
        const placement = [0, 0, 0, 0.75] as const
        const first = { ...main, color: blue, placement }
        const second = { ...main, color: red, placement }
        const layers: MakerFaceBase = {
          ...face,
          cheek: { ...main, color: green, adjustment },
          lip: { ...map(white, black, white, black), color: blue, adjustment },
          paintMask: map(black, black, white, white),
          paints: [first, second],
          mole: { ...map(black, black, black, white), color: green, offset: [0, 0], size: 0.75 },
        }
        target.update(layers)
        frames.push(await pixels(handle))
        target.update({
          ...face,
          paints: [
            { ...map(red, green, blue, white), color: white, placement: [0, 0, 0.25, 0.75] },
            undefined,
          ],
        })
        frames.push(await pixels(handle))
        target.update({
          ...face,
          main: { ...map(white, black, black, black), scaleOffset: [-1, 1, 1, 0] },
          primary: white,
          secondary: white,
        })
        frames.push(await pixels(handle), await pixels(handle, 1))
        const failures: string[] = []
        for (const check of [
          () => prepare({ ...face, size: 3 }, 'disabled'),
          () => target.update(body),
          () => target.update({ ...face, size: 4 }),
          () => target.update({ ...face, primary: [NaN, 0, 0, 1] }),
          () =>
            target.update({
              ...face,
              mask: { ...main, image: { ...main.image, pixels: new Uint8Array(0) } },
            }),
        ]) {
          try {
            check()
          } catch (e) {
            failures.push(String(e))
          }
        }
        frames.push(await pixels(handle))
        target.update(face)
        frames.push(await pixels(handle))
        target.destroy()
        try {
          target.update(face)
        } catch (e) {
          failures.push(String(e))
        }
        const next = prepare(body, 'disabled')
        frames.push(await pixels(next.texture))
        next.update({ ...body, paints: [{ ...first, color: white }, undefined] })
        frames.push(await pixels(next.texture))
        next.update({
          ...body,
          tanColor: [0, 0, 1, 0.5],
          secondary: [0, 1, 0, 0],
          nailColor: white,
        })
        frames.push(await pixels(next.texture))
        next.destroy()
        buf.destroy()
        return { frames, failures, validation: (await device.popErrorScope())?.message }
      } finally {
        device.destroy()
      }
    }, level)
    if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
    test.skip(!result, 'No WebGPU adapter on this host')
    if (!result) return
    expect(result.validation).toBeUndefined()
    expect(result.failures).toEqual([
      expect.stringContaining('Invalid Maker skin base target'),
      expect.stringContaining('Incompatible Maker skin base target'),
      expect.stringContaining('Incompatible Maker skin base target'),
      expect.stringContaining('skin base parameters'),
      expect.stringContaining('Invalid Maker texture extent'),
      expect.stringContaining('Inactive Maker skin base'),
    ])
    const red = [255, 0, 0, 255],
      green = [0, 255, 0, 255],
      blue = [0, 0, 255, 255],
      black = [0, 0, 0, 255],
      white = [255, 255, 255, 255]
    const face = [red, green, white, white]
    const moved = [black, white, black, black]
    const purple = [188, 0, 188, 255]
    expect(result.frames).toEqual([
      face,
      [blue, green, red, green],
      [blue, red, white, green],
      moved,
      [[64, 64, 64, 255]],
      moved,
      face,
      [red, black, black, blue],
      [white, white, green, white],
      [red, red, purple, purple],
    ])
  })
}
