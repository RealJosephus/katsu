import type { EyeTexture } from '../assets/makerEyes'

/** One bilinear mip, in Unity row order. A compressed block is four
 * texels wide and four rows high. writeTexture accepts a tight row pitch. */
export function uploadEyeTexture(device: GPUDevice, image: EyeTexture) {
  const { width, height, pixels, format, srgb, repeat } = image
  const compressed = format !== 'rgba8'
  if (compressed && !device.features.has('texture-compression-bc'))
    throw new Error('Expected expanded Maker eye texture')
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    Math.max(width, height) > device.limits.maxTextureDimension2D ||
    (compressed && (width % 4 || height % 4)) ||
    pixels.byteLength !== width * height * (compressed ? 1 : 4)
  )
    throw new RangeError('Invalid Maker eye texture extent')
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
  const mode = repeat ? 'repeat' : 'clamp-to-edge'
  const sampler = device.createSampler({
    addressModeU: mode,
    addressModeV: mode,
    magFilter: 'linear',
    minFilter: 'linear',
  })
  const size: GPUExtent3D = [width, height]
  const texture = device.createTexture({
    size,
    format: target,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  })
  try {
    device.queue.writeTexture({ texture }, pixels, { bytesPerRow: width * 4 }, size)
    return { view: texture.createView(), sampler, destroy: () => texture.destroy() }
  } catch (error) {
    texture.destroy()
    throw error
  }
}
