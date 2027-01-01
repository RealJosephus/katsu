import type { MakerTexture } from '../assets/makerTextures'
import { makerAnisotropy } from '../scene/makerEyeLight'
import { uploadMakerTexture } from './texture'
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

export function createLitTextures(
  device: GPUDevice,
  quality: Parameters<typeof makerAnisotropy>[1],
  own: <T extends { destroy(): void }>(resource: T) => T,
) {
  const images = new Map<MakerTexture, ReturnType<typeof uploadMakerTexture>>()
  function constant(green: number, alpha: number): MakerTexture {
    return {
      width: 1,
      height: 1,
      srgb: false,
      format: 'rgba8',
      repeat: false,
      anisotropy: 0,
      pixels: Uint8Array.of(0, green, 0, alpha),
    }
  }
  const black = constant(0, 0)
  // The missing normal samples AG = 127/255. An exact half changes
  // which side of a ramp transition a grazing fragment occupies.
  const bump = constant(127, 127)
  function texture(image: MakerTexture) {
    let loaded = images.get(image)
    if (!loaded) {
      const aniso = makerAnisotropy(image.anisotropy ?? 1, quality)
      loaded = own(uploadMakerTexture(device, image, aniso))
      images.set(image, loaded)
    }
    return loaded
  }
  return { texture, black, bump }
}
