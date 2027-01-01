import type { MakerTexture } from '../assets/makerTextures'
import { makerAnisotropy } from '../scene/makerEyeLight'
import type { MakerSkinSource } from '../scene/makerSkinBase'
import { checkVector } from './skinInput'
import { makerSampler, uploadMakerTexture } from './texture'
import shader from './makerSkinBase.wgsl?raw'

type Quality = Parameters<typeof makerAnisotropy>[1]
type Upload = ReturnType<typeof uploadMakerTexture>
const identity = [1, 1, 0, 0] as const
const zero = [0, 0, 0, 0] as const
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
const black = constant(0)
const white = constant(255)

function parameters(source: MakerSkinSource) {
  const { main, mask, paintMask, primary, secondary, paints } = source
  if (!main?.image || paints.length !== 2) throw new Error('Invalid Maker skin base layers')
  const face = source.kind === 'face'
  const [first, second] = paints
  const cheek = face ? source.cheek : source.tan
  const lip = face ? source.lip : undefined
  const mole = face ? source.mole : undefined
  const maps = [main, mask, paintMask, first, second, cheek, lip, mole]
  if (maps.some((map) => map && (!map.image || map.scaleOffset.length !== 4)))
    throw new Error('Invalid Maker skin base maps')
  const vectors = [
    primary,
    secondary,
    first?.color ?? zero,
    second?.color ?? zero,
    face ? (source.cheek?.color ?? zero) : source.tanColor,
    face ? (lip?.color ?? zero) : source.nailColor,
    mole?.color ?? zero,
    first?.placement ?? zero,
    second?.placement ?? zero,
    face ? (source.cheek?.adjustment ?? zero) : zero,
    lip?.adjustment ?? zero,
    mole ? [...mole.offset, 0, mole.size] : zero,
    ...maps.map((map) => map?.scaleOffset ?? identity),
  ]
  if (vectors.some((v) => v.length !== 4)) throw new Error('Invalid Maker skin base vector')
  const data = Float32Array.from(vectors.flat())
  checkVector(data, 80, 'skin base parameters')
  const images = [
    main.image,
    mask?.image ?? (face ? white : black),
    paintMask?.image ?? white,
    first?.image ?? black,
    second?.image ?? black,
    cheek?.image ?? (face ? black : white),
    lip?.image ?? black,
    mole?.image ?? black,
  ]
  return { data, images }
}

/** Compile once per device. A successful repaint retains the target view,
 * so expression and clothing passes can keep their existing bindings. */
export async function createSkinPainter(device: GPUDevice) {
  const module = device.createShaderModule({ label: 'Maker skin base', code: shader })
  const visibility = GPUShaderStage.FRAGMENT
  const entries: GPUBindGroupLayoutEntry[] = [{ binding: 0, visibility, buffer: {} }]
  for (let i = 0; i < 8; i++) {
    entries.push(
      { binding: i * 2 + 1, visibility, sampler: {} },
      { binding: i * 2 + 2, visibility, texture: {} },
    )
  }
  const material = device.createBindGroupLayout({ entries })
  const layout = device.createPipelineLayout({ bindGroupLayouts: [material] })
  function pipeline(entryPoint: string) {
    return device.createRenderPipelineAsync({
      label: 'Maker skin base ' + entryPoint,
      layout: entryPoint === 'reduce' ? 'auto' : layout,
      vertex: { module, entryPoint: 'cover' },
      fragment: {
        module,
        entryPoint,
        targets: [{ format: entryPoint === 'reduce' ? 'rgba8unorm' : format }],
      },
    })
  }
  const [face, body, reduce] = await Promise.all([
    pipeline('face'),
    pipeline('body'),
    pipeline('reduce'),
  ])
  const filter = makerSampler(device, false)
  return function prepare(source: MakerSkinSource, quality: Quality) {
    const { size, kind } = source
    if (
      (kind !== 'face' && kind !== 'body') ||
      !Number.isInteger(size) ||
      size < 1 ||
      size > device.limits.maxTextureDimension2D ||
      size & (size - 1)
    )
      throw new RangeError('Invalid Maker skin base target')
    const mipLevelCount = 1 + Math.log2(size)
    const compatible = !device.features.has('core-features-and-limits')
    const texture = device.createTexture({
      label: 'Maker ' + kind + ' base',
      size: [size, size],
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
        size: 320,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      })
      uniform = buffer
      // Compatibility devices cannot reinterpret a view as UNORM. Copy
      // the same stored bytes to and from a second image on the GPU.
      if (compatible && size > 1)
        scratch = device.createTexture({
          label: 'Maker encoded mip levels',
          size: [size, size],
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
          format: size === 1 ? format : 'rgba8unorm',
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
      function update(next: MakerSkinSource) {
        if (disposed) throw new Error('Inactive Maker skin base')
        if (next.kind !== kind || next.size !== size)
          throw new Error('Incompatible Maker skin base target')
        const { data, images: required } = parameters(next)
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
          pass.setPipeline(i === 0 ? (kind === 'face' ? face : body) : reduce)
          pass.setBindGroup(0, i === 0 ? current : reductions[i - 1]!)
          pass.draw(3)
          pass.end()
          if (scratch) {
            const width = size >> i
            const base = { texture, mipLevel: i }
            const encoded = { texture: scratch, mipLevel: i }
            encoder.copyTextureToTexture(i === 0 ? base : encoded, i === 0 ? encoded : base, [
              width,
              width,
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
