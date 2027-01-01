import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'
import type { MakerTextureReader } from '../src/gpu/texture'

for (const level of ['core', 'compatibility'] as const) {
  test(
    'publishes a complete material mip chain across separate GPU writes on ' + level,
    async ({ page }) => {
      await openRuntime(page)
      const result = await page.evaluate(async (level) => {
        const adapter = await navigator.gpu?.requestAdapter({ featureLevel: level })
        if (!adapter) return null
        const bc = adapter.features.has('texture-compression-bc')
        const device = await adapter.requestDevice({
          requiredFeatures: bc ? ['texture-compression-bc'] : [],
        })
        device.pushErrorScope('validation')
        try {
          const path = '/gpu/texture.js'
          const { uploadMakerTextureWindows }: typeof import('../src/gpu/texture') = await import(
            path
          )
          const shader = device.createShaderModule({
            code: `
       @group(0) @binding(0) var source: texture_2d<f32>;
       @vertex fn vs(@builtin(vertex_index) n:u32) -> @builtin(position) vec4f {
         return vec4f(array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[n],0,1);
       }
       @fragment fn fs(@builtin(position) p:vec4f) -> @location(0) vec4f {
         return textureLoad(source,vec2i(0),i32(p.x));
       }`,
          })
          const pipeline = await device.createRenderPipelineAsync({
            layout: 'auto',
            vertex: { module: shader },
            fragment: { module: shader, targets: [{ format: 'rgba8unorm' }] },
          })
          const target = device.createTexture({
            size: [3, 1],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
          })
          const staging = device.createBuffer({
            size: 12,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
          })
          const rows: number[][] = []
          const failures: string[] = []
          for (const packed of bc ? [false, true] : [false]) {
            const read: MakerTextureReader = async (start, compressed) => {
              if (compressed !== bc || (start !== 0 && start !== 1))
                throw new Error('Unexpected request')
              const size = start ? 2 : 4
              const pixels = new Uint8Array(packed ? (start ? 16 : 8) : start ? 20 : 64)
              if (packed) {
                pixels.set(start ? [224, 7] : [0, 248])
                if (start) pixels.set([31, 0], 8)
              } else
                for (let i = 0; i < pixels.length; i += 4) {
                  pixels[i + (start ? (i === 16 ? 2 : 1) : 0)] = 255
                  pixels[i + 3] = 255
                }
              return {
                range: { token: 'test', version: '1', size: 256, offset: 16, length: 128 },
                pathId: 11n,
                objectName: 'Surface',
                width: 4,
                height: 4,
                storedMipCount: 3,
                mipCount: 3,
                firstLevel: start,
                nextLevel: start ? null : 1,
                texture: {
                  width: size,
                  height: size,
                  format: packed ? 'bc1' : 'rgba8',
                  repeat: false,
                  srgb: false,
                  mipCount: start ? 2 : 1,
                  pixels,
                },
              }
            }
            const upload = await uploadMakerTextureWindows(
              device,
              read,
              new AbortController().signal,
            )
            try {
              const encoder = device.createCommandEncoder()
              const pass = encoder.beginRenderPass({
                colorAttachments: [
                  { view: target.createView(), loadOp: 'clear', storeOp: 'store' },
                ],
              })
              pass.setPipeline(pipeline)
              pass.setBindGroup(
                0,
                device.createBindGroup({
                  layout: pipeline.getBindGroupLayout(0),
                  entries: [{ binding: 0, resource: upload.view }],
                }),
              )
              pass.draw(3)
              pass.end()
              encoder.copyTextureToBuffer({ texture: target }, { buffer: staging }, [3, 1])
              device.queue.submit([encoder.finish()])
              await staging.mapAsync(GPUMapMode.READ)
              rows.push([...new Uint8Array(staging.getMappedRange())])
              staging.unmap()
            } finally {
              upload.destroy()
            }
            if (packed) continue
            for (const fault of ['source', 'reused', 'level', 'missing', 'length', 'cancel']) {
              const controller = new AbortController()
              const shared = { token: 'test', version: '1', size: 256, offset: 16, length: 128 }
              try {
                const image = await uploadMakerTextureWindows(
                  device,
                  async (...args) => {
                    const page = await read(...args)
                    if (fault === 'reused') {
                      if (page.firstLevel) shared.version = 'other'
                      return { ...page, range: shared }
                    }
                    if (fault === 'missing') return { ...page, nextLevel: null }
                    if (page.firstLevel) {
                      if (fault === 'cancel') controller.abort()
                      if (fault === 'source')
                        return { ...page, range: { ...page.range, version: 'other' } }
                      if (fault === 'level') return { ...page, firstLevel: 2 }
                      if (fault === 'length')
                        return { ...page, texture: { ...page.texture, pixels: new Uint8Array(4) } }
                    }
                    return page
                  },
                  controller.signal,
                )
                image.destroy()
                failures.push('accepted')
              } catch (e) {
                failures.push(e instanceof DOMException ? e.name : (e as Error).message)
              }
            }
          }
          const error = await device.popErrorScope()
          if (error) throw new Error(error.message)
          return { rows, bc, failures }
        } finally {
          device.destroy()
        }
      }, level)
      if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
      test.skip(!result, 'No WebGPU adapter on this host')
      if (!result) return
      const pixels = [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]
      expect(result.rows).toEqual(result.bc ? [pixels, pixels] : [pixels])
      expect(result.failures).toEqual([
        expect.stringContaining('version'),
        expect.stringContaining('version'),
        'Maker texture source or level changed',
        'Invalid Maker texture continuation',
        'Invalid Maker texture extent',
        'AbortError',
      ])
    },
  )
}
