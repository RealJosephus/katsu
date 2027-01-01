import { makerMipLayout, type MakerTexture } from '../assets/makerTextures'

export function makerSampler(
  device: GPUDevice,
  repeat: boolean,
  maxAnisotropy = 1,
  trilinear = false,
) {
  if (!Number.isInteger(maxAnisotropy) || maxAnisotropy < 1 || maxAnisotropy > 16)
    throw new RangeError('Invalid Maker sampler anisotropy')
  const mode = repeat ? 'repeat' : 'clamp-to-edge'
  return device.createSampler({
    addressModeU: mode,
    addressModeV: mode,
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: trilinear || maxAnisotropy > 1 ? 'linear' : 'nearest',
    maxAnisotropy,
  })
}

/** Preserve source mip levels, filtering and Unity row order. */
export function uploadMakerTexture(device: GPUDevice, image: MakerTexture, maxAnisotropy = 1) {
  const { width, height, pixels, format, srgb, repeat, mipCount = 1 } = image
  const layout = makerMipLayout(width, height, mipCount, format)
  const compressed = format !== 'rgba8'
  if (compressed && format !== 'bc1' && format !== 'bc3' && format !== 'bc7')
    throw new Error('Unsupported Maker texture format')
  if (compressed && !device.features.has('texture-compression-bc'))
    throw new Error('Expected expanded Maker texture')
  if (
    Math.max(width, height) > device.limits.maxTextureDimension2D ||
    (compressed && (width % 4 || height % 4)) ||
    pixels.byteLength !== layout.bytes
  )
    throw new RangeError('Invalid Maker texture extent')
  const linear = format === 'rgba8' ? 'rgba8unorm' : (`${format}-rgba-unorm` as const)
  const target: GPUTextureFormat = srgb ? `${linear}-srgb` : linear
  const sampler = makerSampler(device, repeat, maxAnisotropy, image.trilinear)
  const size: GPUExtent3D = [width, height]
  const texture = device.createTexture({
    size,
    mipLevelCount: mipCount,
    format: target,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  })
  try {
    for (const { mipLevel, width, height, row, offset } of layout.levels) {
      // Copies into BC tails use physical extents, even at 2x2 and 1x1.
      device.queue.writeTexture(
        { texture, mipLevel },
        pixels,
        { offset, bytesPerRow: row },
        compressed ? [Math.ceil(width / 4) * 4, Math.ceil(height / 4) * 4] : [width, height],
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
