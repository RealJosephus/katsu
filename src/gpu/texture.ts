import { makerMipLayout, type MakerTexture } from '../assets/makerTextures'

export function makerSampler(device: GPUDevice, repeat: boolean, maxAnisotropy = 1) {
  if (!Number.isInteger(maxAnisotropy) || maxAnisotropy < 1 || maxAnisotropy > 16)
    throw new RangeError('Invalid Maker sampler anisotropy')
  const mode = repeat ? 'repeat' : 'clamp-to-edge'
  return device.createSampler({
    addressModeU: mode,
    addressModeV: mode,
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: maxAnisotropy > 1 ? 'linear' : 'nearest',
    maxAnisotropy,
  })
}

/** Preserve source mip levels and bilinear sampling in Unity row order. */
export function uploadMakerTexture(device: GPUDevice, image: MakerTexture, maxAnisotropy = 1) {
  const { width, height, pixels, format, srgb, repeat, mipCount = 1 } = image
  const layout = makerMipLayout(width, height, mipCount)
  const compressed = format !== 'rgba8'
  if (compressed && format !== 'bc3' && format !== 'bc7')
    throw new Error('Unsupported Maker texture format')
  if (compressed && !device.features.has('texture-compression-bc'))
    throw new Error('Expected expanded Maker texture')
  if (
    Math.max(width, height) > device.limits.maxTextureDimension2D ||
    (compressed && (width % 4 || height % 4)) ||
    pixels.byteLength !== (compressed ? layout.bytes : layout.texels * 4)
  )
    throw new RangeError('Invalid Maker texture extent')
  const target: GPUTextureFormat =
    format === 'bc3'
      ? srgb
        ? 'bc3-rgba-unorm-srgb'
        : 'bc3-rgba-unorm'
      : format === 'bc7'
        ? srgb
          ? 'bc7-rgba-unorm-srgb'
          : 'bc7-rgba-unorm'
        : srgb
          ? 'rgba8unorm-srgb'
          : 'rgba8unorm'
  const sampler = makerSampler(device, repeat, maxAnisotropy)
  const size: GPUExtent3D = [width, height]
  const texture = device.createTexture({
    size,
    mipLevelCount: mipCount,
    format: target,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  })
  try {
    for (const { mipLevel, width, height, row, offset, texel } of layout.levels) {
      // Copies into BC tails use physical extents, even at 2x2 and 1x1.
      device.queue.writeTexture(
        { texture, mipLevel },
        pixels,
        compressed ? { offset, bytesPerRow: row } : { offset: texel * 4, bytesPerRow: width * 4 },
        compressed ? [row / 4, Math.ceil(height / 4) * 4] : [width, height],
      )
    }
    return { view: texture.createView(), sampler, destroy: () => texture.destroy() }
  } catch (error) {
    texture.destroy()
    throw error
  }
}

export function uploadEyeTexture(device: GPUDevice, image: MakerTexture) {
  if ((image.mipCount ?? 1) !== 1) throw new RangeError('Expected a single Maker eye level')
  return uploadMakerTexture(device, image)
}
