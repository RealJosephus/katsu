import { skinVertexLayout } from './skin'

export const litVertexBuffers: GPUVertexBufferLayout[] = [
  skinVertexLayout,
  { arrayStride: 8, attributes: [{ shaderLocation: 2, offset: 0, format: 'float32x2' }] },
  {
    arrayStride: 32,
    attributes: [
      { shaderLocation: 3, offset: 0, format: 'float32x4' },
      { shaderLocation: 4, offset: 16, format: 'float32x3' },
    ],
  },
]

/** The screen mask is generated in HDR target row order. Never keep
 * sampling a previous frame's mask when a light or caster is disabled. */
export function createScreenShadows(device: GPUDevice, white: GPUTextureView) {
  const layout = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} }],
  })
  const group = (resource: GPUTextureView) =>
    device.createBindGroup({ layout, entries: [{ binding: 0, resource }] })
  const unshadowed = group(white)
  const loaded = new WeakMap<GPUTexture, GPUBindGroup>()
  function bind(target: GPUTexture, mask?: GPUTexture) {
    if (!mask) return unshadowed
    if (
      mask.format !== 'r8unorm' ||
      mask.width !== target.width ||
      mask.height !== target.height ||
      mask.dimension !== '2d' ||
      mask.depthOrArrayLayers !== 1 ||
      mask.sampleCount !== 1 ||
      !(mask.usage & GPUTextureUsage.TEXTURE_BINDING)
    )
      throw new Error('Invalid Maker screen shadow mask')
    let active = loaded.get(mask)
    if (!active) {
      active = group(mask.createView())
      loaded.set(mask, active)
    }
    return active
  }
  return { layout, bind }
}
