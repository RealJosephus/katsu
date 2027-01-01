import { assertOrigin } from '../io/source'
import {
  makerMipLayout,
  makerMipPlan,
  type MakerTexture,
  type MakerMipWindow,
} from '../assets/makerTextures'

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

function createUpload(
  device: GPUDevice,
  image: Omit<MakerTexture, 'pixels'>,
  maxAnisotropy: number,
  contiguous?: ReturnType<typeof makerMipLayout>,
) {
  const { width, height, format, srgb, repeat, mipCount = 1, trilinear, anisotropy } = image
  const plan = contiguous ?? makerMipPlan(width, height, mipCount, format)
  const compressed = format !== 'rgba8'
  if (compressed && format !== 'bc1' && format !== 'bc3' && format !== 'bc7')
    throw new Error('Unsupported Maker texture format')
  if (compressed && !device.features.has('texture-compression-bc'))
    throw new Error('Expected expanded Maker texture')
  if (
    Math.max(width, height) > device.limits.maxTextureDimension2D ||
    (compressed && (width % 4 || height % 4))
  )
    throw new RangeError('Invalid Maker texture extent')
  const linear = format === 'rgba8' ? 'rgba8unorm' : (`${format}-rgba-unorm` as const)
  const target: GPUTextureFormat = srgb ? `${linear}-srgb` : linear
  const sampler = makerSampler(device, repeat, maxAnisotropy, trilinear)
  const size: GPUExtent3D = [width, height]
  const texture = device.createTexture({
    size,
    mipLevelCount: mipCount,
    format: target,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  })

  let next = 0
  function write(part: MakerTexture) {
    const { pixels, mipCount: count = 1 } = part
    const first = plan.levels[next]
    if (
      !first ||
      part.width !== first.width ||
      part.height !== first.height ||
      part.format !== format ||
      part.srgb !== srgb ||
      part.repeat !== repeat ||
      part.trilinear !== trilinear ||
      part.anisotropy !== anisotropy ||
      next + count > mipCount
    )
      throw new RangeError('Inconsistent Maker texture levels')
    const layout = contiguous ?? makerMipLayout(part.width, part.height, count, format)
    if (pixels.byteLength !== layout.bytes) throw new RangeError('Invalid Maker texture extent')
    for (const { mipLevel, width, height, row, offset } of layout.levels) {
      // Copies into BC tails use physical extents, even at 2x2 and 1x1.
      device.queue.writeTexture(
        { texture, mipLevel: next + mipLevel },
        pixels,
        { offset, bytesPerRow: row },
        compressed ? [Math.ceil(width / 4) * 4, Math.ceil(height / 4) * 4] : [width, height],
      )
    }

    next += count
    return next === mipCount ? null : next
  }
  const destroy = () => texture.destroy()
  function finish() {
    if (next !== mipCount) throw new Error('Incomplete Maker texture')
    return { view: texture.createView(), sampler, destroy }
  }
  return { write, destroy, finish }
}

/** Preserve source mip levels, filtering and Unity row order. */
export function uploadMakerTexture(device: GPUDevice, image: MakerTexture, maxAnisotropy = 1) {
  const layout = makerMipLayout(image.width, image.height, image.mipCount ?? 1, image.format)
  if (image.pixels.byteLength !== layout.bytes) throw new RangeError('Invalid Maker texture extent')
  const upload = createUpload(device, image, maxAnisotropy, layout)
  try {
    upload.write(image)
    return upload.finish()
  } catch (error) {
    upload.destroy()
    throw error
  }
}

export type MakerTextureReader = (
  firstLevel: number,
  compressed: boolean,
  signal: AbortSignal,
) => Promise<MakerMipWindow>

/** Each window owns only its own levels. Do not retain earlier pixel buffers
 * across reads, and never publish a texture with a missing or substituted tail. */
export async function uploadMakerTextureWindows(
  device: GPUDevice,
  read: MakerTextureReader,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const compressed = device.features.has('texture-compression-bc')
  let pending:
    { upload: ReturnType<typeof createUpload>; first: Omit<MakerMipWindow, 'texture'> } | undefined
  try {
    let next: number | null = 0
    while (true) {
      const window = await read(next, compressed, signal)
      signal.throwIfAborted()
      if (!pending) {
        const { texture, ...header } = window
        const { pixels: _, ...info } = texture
        if (header.mipCount !== (header.storedMipCount === 0 ? 1 : header.storedMipCount))
          throw new Error('Invalid stored Maker mip count')
        const upload = createUpload(
          device,
          { ...info, width: header.width, height: header.height, mipCount: header.mipCount },
          info.anisotropy === 0 ? 1 : (info.anisotropy ?? 1),
        )
        pending = { upload, first: { ...header, range: { ...header.range } } }
      }
      const { width, height, mipCount, storedMipCount, objectName, pathId, range } = pending.first
      assertOrigin(window.range, range)
      if (
        window.pathId !== pathId ||
        window.objectName !== objectName ||
        window.range.offset !== range.offset ||
        window.range.length !== range.length ||
        window.width !== width ||
        window.height !== height ||
        window.mipCount !== mipCount ||
        window.storedMipCount !== storedMipCount ||
        window.firstLevel !== next
      )
        throw new Error('Maker texture source or level changed')
      next = pending.upload.write(window.texture)
      if (next !== window.nextLevel) throw new Error('Invalid Maker texture continuation')
      if (next === null) return pending.upload.finish()
    }
  } catch (error) {
    pending?.upload.destroy()
    throw error
  }
}

export function uploadEyeTexture(device: GPUDevice, image: MakerTexture) {
  if ((image.mipCount ?? 1) !== 1) throw new RangeError('Expected a single Maker eye level')
  return uploadMakerTexture(device, image)
}
