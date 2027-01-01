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
          const { uploadEyeTexture, uploadMakerTexture }: typeof import('../src/gpu/texture') =
            await import(path)
          // The first consumer in Maker is a fragment shader. SwiftShader can
          // expose stale BC samples to compute before the first draw. Verify
          // both the first draw and the full-precision compute readback.
          const shader = device.createShaderModule({
            code: `
            @group(0) @binding(0) var t:texture_2d<f32>;
            @group(0) @binding(1) var s:sampler;
            @vertex fn vs(@builtin(vertex_index) n:u32) -> @builtin(position) vec4f {
              return vec4f(array<vec2f,3>(vec2f(-1,-1),vec2f(3,-1),vec2f(-1,3))[n],0,1);
            }
            @fragment fn fs(@builtin(position) p:vec4f) -> @location(0) vec4f {
              if textureNumLevels(t) > 1u {
                return textureSampleLevel(t,s,vec2f(0.5),floor(p.x));
              }
              return textureSample(t,s,vec2f(0.5,p.x*0.5));
            }`,
          })
          const draw = await device.createRenderPipelineAsync({
            layout: 'auto',
            vertex: { module: shader },
            fragment: { module: shader, targets: [{ format: 'rgba8unorm' }] },
          })
          const first = device.createTexture({
            size: [3, 1],
            format: 'rgba8unorm',
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
          })
          const rows: number[][] = []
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
              let level=select(0.0,0.25+f32(index.x),textureNumLevels(t)>1u);
              colors[index.x]=textureSampleLevel(t,s,vec2f(0.5,v),level);
            }`,
              }),
            },
          })
          const buffer = device.createBuffer({
            size: 48,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
          })
          const staging = device.createBuffer({
            size: 60,
            usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
          })
          async function sample(
            format: 'bc1' | 'bc3' | 'bc7' | 'rgba8',
            pixels: Uint8Array<ArrayBuffer>,
            repeat: boolean,
            srgb: boolean,
            mipCount = 1,
            trilinear = false,
            reference?: GPUSampler,
          ) {
            const upload = mipCount === 1 ? uploadEyeTexture : uploadMakerTexture
            const image = upload(device, {
              pixels,
              width: 4,
              height: mipCount === 1 ? 8 : 4,
              mipCount,
              trilinear,
              format,
              repeat,
              srgb,
            })
            try {
              const enc = device.createCommandEncoder()
              const inputs = [
                { binding: 0, resource: image.view },
                { binding: 1, resource: reference ?? image.sampler },
              ]
              const render = enc.beginRenderPass({
                colorAttachments: [{ view: first.createView(), loadOp: 'clear', storeOp: 'store' }],
              })
              render.setPipeline(draw)
              render.setBindGroup(
                0,
                device.createBindGroup({ layout: draw.getBindGroupLayout(0), entries: inputs }),
              )
              render.draw(3)
              render.end()
              enc.copyTextureToBuffer({ texture: first }, { buffer: staging, offset: 48 }, [3, 1])
              const pass = enc.beginComputePass()
              pass.setPipeline(pipeline)
              pass.setBindGroup(
                0,
                device.createBindGroup({
                  layout: pipeline.getBindGroupLayout(0),
                  entries: [...inputs, { binding: 2, resource: { buffer } }],
                }),
              )
              pass.dispatchWorkgroups(3)
              pass.end()
              enc.copyBufferToBuffer(buffer, 0, staging, 0, 48)
              device.queue.submit([enc.finish()])
              await staging.mapAsync(GPUMapMode.READ)
              const mapped = staging.getMappedRange()
              const values = [...new Float32Array(mapped, 0, 12)]
              rows.push([...new Uint8Array(mapped, 48, 12)])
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
          // Each smaller mip has a distinct color. Both BC tails occupy a
          // full block even though the last level contains only one pixel.
          const levels = new Uint8Array(84)
          for (let i = 0; i < 21; i++)
            levels.set(
              i < 16 ? [255, 0, 0, 255] : i < 20 ? [0, 255, 0, 255] : [0, 0, 255, 255],
              4 * i,
            )
          const nearest = await sample('rgba8', levels, false, false, 3)
          const filtered = await sample('rgba8', levels, false, false, 3, true)
          // Interpolation of normalized bytes can differ by one float ULP
          // between devices. Require exact agreement with a native sampler.
          const native = device.createSampler({
            minFilter: 'linear',
            magFilter: 'linear',
            mipmapFilter: 'linear',
          })
          const reference = await sample('rgba8', levels, false, false, 3, false, native)
          if (bc) {
            const mips = new Uint8Array(48)
            for (const [i, color] of [0xf800, 0x07e0, 0x001f].entries()) {
              mips[16 * i] = 255
              new DataView(mips.buffer).setUint16(16 * i + 8, color, true)
            }
            await sample('bc3', mips, false, false, 3)
            const mask = new Uint8Array(24)
            mask.set([0, 248])
            mask.set([224, 7], 8)
            mask.fill(255, 16)
            await sample('bc1', mask, false, false, 3)
          }
          const error = await device.popErrorScope()
          if (error) throw new Error(error.message)
          return { clamped, repeated, dxt, bc7, bc, rows, nearest, filtered, reference }
        } finally {
          device.destroy()
        }
      }, level)
      if (test.info().project.name === 'webgpu') expect(result).toBeTruthy()
      test.skip(!result, 'No WebGPU adapter on this host')
      if (!result) return
      expect(result.rows[0]).toEqual([55, 0, 0, 255, 0, 255, 0, 0, 0, 255, 0, 0])
      expect(result.rows[1]).toEqual([128, 0, 0, 255, 0, 255, 0, 0, 128, 0, 0, 255])
      const mips = [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]
      const mask = [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 0, 0]
      expect(result.rows.slice(2 + (result.bc ? 2 : 0))).toEqual(
        result.bc ? [mips, mips, mips, mips, mask] : [mips, mips, mips],
      )
      expect(result.nearest).toEqual([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1])
      expect(result.filtered).toEqual(result.reference)
      expect(result.filtered.map((v) => Math.round(v * 255))).toEqual([
        191, 64, 0, 255, 0, 191, 64, 255, 0, 0, 255, 255,
      ])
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
        expect(result.rows[2]).toEqual([255, 0, 0, 255, 0, 255, 0, 0, 255, 0, 0, 255])
        expect(result.rows[3]).toEqual([254, 0, 0, 254, 0, 254, 0, 254, 0, 254, 0, 254])
        expect(result.dxt).toEqual([1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1])
        const full = expect.closeTo(254 / 255, 3)
        expect(result.bc7).toEqual([full, 0, 0, full, 0, full, 0, full, 0, full, 0, full])
      }
    },
  )
}
