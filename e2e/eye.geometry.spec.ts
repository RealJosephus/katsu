import { test, expect } from '@playwright/test'
import { openRuntime } from './browser'

for (const level of ['core', 'compatibility'] as const) {
  test(
    'samples compressed and expanded Maker eye images in Unity row order on ' + level,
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
          const { uploadEyeTexture }: typeof import('../src/gpu/texture') = await import(path)
          const pipeline = await device.createComputePipelineAsync({
            layout: 'auto',
            compute: {
              entryPoint: 'sampleRows',
              module: device.createShaderModule({
                code: `
            @group(0) @binding(0) var t:texture_2d<f32>;
            @group(0) @binding(1) var s:sampler;
            @group(0) @binding(2) var<storage,read_write> colors:array<vec4f>;
            @compute @workgroup_size(1)
            fn sampleRows(@builtin(global_invocation_id) index:vec3u){
              let v=0.25+0.5*f32(index.x);
              colors[index.x]=textureSampleLevel(t,s,vec2f(0.5,v),0.0);
            }`,
              }),
            },
          })
          const buffer = device.createBuffer({
            size: 48,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
          })
          const staging = device.createBuffer({
            size: 48,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
          })
          async function sample(
            format: 'bc3' | 'bc7' | 'rgba8',
            pixels: Uint8Array<ArrayBuffer>,
            repeat: boolean,
            srgb: boolean,
          ) {
            const image = uploadEyeTexture(device, {
              pixels,
              width: 4,
              height: 8,
              format,
              repeat,
              srgb,
            })
            try {
              const enc = device.createCommandEncoder()
              const pass = enc.beginComputePass()
              pass.setPipeline(pipeline)
              pass.setBindGroup(
                0,
                device.createBindGroup({
                  layout: pipeline.getBindGroupLayout(0),
                  entries: [
                    { binding: 0, resource: image.view },
                    { binding: 1, resource: image.sampler },
                    { binding: 2, resource: { buffer } },
                  ],
                }),
              )
              pass.dispatchWorkgroups(3)
              pass.end()
              enc.copyBufferToBuffer(buffer, 0, staging, 0, 48)
              device.queue.submit([enc.finish()])
              await staging.mapAsync(GPUMapMode.READ)
              const values = [...new Float32Array(staging.getMappedRange())]
              staging.unmap()
              return values
            } finally {
              image.destroy()
            }
          }
          const rgba = new Uint8Array(128)
          for (let i = 0; i < 32; i++) rgba.set(i < 16 ? [128, 0, 0, 255] : [0, 255, 0, 0], 4 * i)
          const clamped = await sample('rgba8', rgba, false, true)
          const repeated = await sample('rgba8', rgba, true, false)
          const blocks = new Uint8Array(32)
          blocks[0] = 255
          blocks[9] = 248
          blocks.set([224, 7], 24)
          const dxt = bc ? await sample('bc3', blocks, true, true) : null
          const packed = new Uint8Array(32)
          for (let i = 0; i < 2; ++i) {
            const bits = 64n | ((127n * 129n) << BigInt(7 + i * 14)) | ((127n * 129n) << 49n)
            new DataView(packed.buffer).setBigUint64(16 * i, bits, true)
          }
          const bc7 = bc ? await sample('bc7', packed, false, false) : null
          const error = await device.popErrorScope()
          if (error) throw new Error(error.message)
          return { clamped, repeated, dxt, bc7, bc }
        } finally {
          device.destroy()
        }
      }, level)
      if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
      test.skip(!result, 'No WebGPU adapter on this host')
      if (!result) return
      expect(result.clamped).toEqual([expect.closeTo(0.21586, 2), 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 0])
      expect(result.repeated).toEqual([
        expect.closeTo(128 / 255, 3),
        0,
        0,
        1,
        0,
        1,
        0,
        0,
        expect.closeTo(128 / 255, 3),
        0,
        0,
        1,
      ])
      if (result.bc) {
        expect(result.dxt).toEqual([1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1])
        const full = expect.closeTo(254 / 255, 3)
        expect(result.bc7).toEqual([full, 0, 0, full, 0, full, 0, full, 0, full, 0, full])
      }
    },
  )
}
