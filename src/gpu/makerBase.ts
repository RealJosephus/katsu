import type { MakerTexture } from '../assets/makerTextures'
import { makerAnisotropy } from '../scene/makerEyeLight'
import { makerSampler, uploadMakerTexture } from './texture'
import base from './makerBase.wgsl?raw'

type Quality = Parameters<typeof makerAnisotropy>[1]
type Upload = ReturnType<typeof uploadMakerTexture>
const format = 'rgba8unorm-srgb'

function constant(value: number): MakerTexture {
  return {
    width: 1,
    height: 1,
    repeat: false,
    srgb: false,
    format: 'rgba8',
    pixels: new Uint8Array(4).fill(value),
    anisotropy: 0,
  }
}
export const black = constant(0)
export const white = constant(255)

interface BaseRecipe<Source extends { readonly kind: string }> {
  readonly label: string
  readonly shader: string
  readonly kinds: readonly Source['kind'][]
  readonly maps: number
  readonly uniformSize: number
  readonly blend?: GPUBlendState
  dimensions(source: Source): readonly [number, number]
  parameters(source: Source): { data: Float32Array<ArrayBuffer>; images: MakerTexture[] }
}

/** Compile once per device. A successful repaint retains the target view,
 * so expression and clothing passes can keep their existing bindings. */
export async function createBasePainter<Source extends { readonly kind: string }>(
  device: GPUDevice,
  recipe: BaseRecipe<Source>,
) {
  const { label, shader, maps, uniformSize, dimensions, parameters } = recipe
  const module = device.createShaderModule({ label: 'Maker ' + label, code: base + shader })
  const visibility = GPUShaderStage.FRAGMENT
  const entries: GPUBindGroupLayoutEntry[] = [{ binding: 0, visibility, buffer: {} }]
  for (let i = 0; i < maps; i++) {
    entries.push(
      { binding: i * 2 + 1, visibility, sampler: {} },
      { binding: i * 2 + 2, visibility, texture: {} },
    )
  }
  const material = device.createBindGroupLayout({ entries })
  const layout = device.createPipelineLayout({ bindGroupLayouts: [material] })
  function pipeline(entryPoint: string) {
    return device.createRenderPipelineAsync({
      label: 'Maker ' + label + ' ' + entryPoint,
      layout: entryPoint === 'reduce' ? 'auto' : layout,
      vertex: { module, entryPoint: 'cover' },
      fragment: {
        module,
        entryPoint,
        targets: [
          entryPoint === 'reduce'
            ? { format: 'rgba8unorm' }
            : { format, ...(recipe.blend && { blend: recipe.blend }) },
        ],
      },
    })
  }
  const [reduce, passes] = await Promise.all([
    pipeline('reduce'),
    Promise.all(recipe.kinds.map(pipeline)),
  ])
  const filter = makerSampler(device, false)
  const valid = (value: number) =>
    Number.isInteger(value) &&
    value >= 1 &&
    value <= device.limits.maxTextureDimension2D &&
    !(value & (value - 1))
  return function prepare(source: Source, quality: Quality) {
    const { kind } = source
    const [width, height] = dimensions(source)
    const paint = passes[recipe.kinds.indexOf(kind)]
    if (!paint || !valid(width) || !valid(height))
      throw new RangeError('Invalid Maker ' + label + ' target')
    const mipLevelCount = 1 + Math.log2(Math.max(width, height))
    const compatible = !device.features.has('core-features-and-limits')
    const texture = device.createTexture({
      label: 'Maker ' + kind + ' base',
      size: [width, height],
      format,
      mipLevelCount,
      viewFormats: compatible ? [] : ['rgba8unorm'],
      usage:
        GPUTextureUsage.RENDER_ATTACHMENT |
        GPUTextureUsage.TEXTURE_BINDING |
        GPUTextureUsage.COPY_SRC |
        GPUTextureUsage.COPY_DST,
    })
    let images = new Map<MakerTexture, Upload>()
    let scratch: GPUTexture | undefined
    let uniform: GPUBuffer | undefined
    let disposed = false
    function destroy() {
      if (disposed) return
      disposed = true
      texture.destroy()
      uniform?.destroy()
      scratch?.destroy()
      for (const image of images.values()) image.destroy()
      images.clear()
    }
    try {
      const buffer = device.createBuffer({
        size: uniformSize,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      })
      uniform = buffer
      // Compatibility devices cannot reinterpret a view as UNORM. Copy
      // the same stored bytes to and from a second image on the GPU.
      if (compatible && mipLevelCount > 1)
        scratch = device.createTexture({
          label: 'Maker encoded mip levels',
          size: [width, height],
          format: 'rgba8unorm',
          mipLevelCount,
          usage:
            GPUTextureUsage.COPY_SRC |
            GPUTextureUsage.COPY_DST |
            GPUTextureUsage.TEXTURE_BINDING |
            GPUTextureUsage.RENDER_ATTACHMENT,
        })
      const pyramid = scratch ?? texture
      const top = texture.createView({ mipLevelCount: 1 })
      const views = Array.from({ length: mipLevelCount }, (_, baseMipLevel) =>
        pyramid.createView({
          format: mipLevelCount === 1 ? format : 'rgba8unorm',
          baseMipLevel,
          mipLevelCount: 1,
        }),
      )
      const reductions = views.slice(0, -1).map((resource) =>
        device.createBindGroup({
          layout: reduce.getBindGroupLayout(0),
          entries: [
            { binding: 1, resource: filter },
            { binding: 2, resource },
          ],
        }),
      )
      let current: GPUBindGroup | undefined
      let bound: MakerTexture[] = []
      const update = (next: Source) => {
        if (disposed) throw new Error('Inactive Maker ' + label)
        const [w, h] = dimensions(next)
        if (next.kind !== kind || w !== width || h !== height)
          throw new Error('Incompatible Maker ' + label + ' target')
        const { data, images: required } = parameters(next)
        if (data.byteLength !== uniformSize || required.length !== maps)
          throw new Error('Invalid Maker ' + label + ' bindings')
        if (!current || required.some((image, i) => image !== bound[i])) {
          const loaded = new Map<MakerTexture, Upload>()
          const bindings: GPUBindGroupEntry[] = [{ binding: 0, resource: { buffer } }]
          try {
            for (const [i, image] of required.entries()) {
              const item =
                loaded.get(image) ??
                images.get(image) ??
                uploadMakerTexture(device, image, makerAnisotropy(image.anisotropy ?? 1, quality))
              loaded.set(image, item)
              bindings.push(
                { binding: i * 2 + 1, resource: item.sampler },
                { binding: i * 2 + 2, resource: item.view },
              )
            }
            current = device.createBindGroup({ layout: material, entries: bindings })
          } catch (error) {
            for (const [image, item] of loaded) if (!images.has(image)) item.destroy()
            throw error
          }
          for (const [image, item] of images) if (!loaded.has(image)) item.destroy()
          images = loaded
          bound = required
        }
        device.queue.writeBuffer(buffer, 0, data)
        const encoder = device.createCommandEncoder()
        for (const [i, view] of views.entries()) {
          const pass = encoder.beginRenderPass({
            colorAttachments: [
              {
                view: i === 0 ? top : view,
                loadOp: 'clear',
                storeOp: 'store',
                clearValue: [0, 0, 0, 0],
              },
            ],
          })
          pass.setPipeline(i === 0 ? paint : reduce)
          pass.setBindGroup(0, i === 0 ? current : reductions[i - 1]!)
          pass.draw(3)
          pass.end()
          if (scratch) {
            const base = { texture, mipLevel: i }
            const encoded = { texture: scratch, mipLevel: i }
            encoder.copyTextureToTexture(i === 0 ? base : encoded, i === 0 ? encoded : base, [
              Math.max(1, width >> i),
              Math.max(1, height >> i),
            ])
          }
        }
        device.queue.submit([encoder.finish()])
      }
      update(source)
      return { texture, update, destroy }
    } catch (error) {
      destroy()
      throw error
    }
  }
}
