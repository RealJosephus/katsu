import type { MakerIrisSource } from '../scene/makerIrisBase'
import { createBasePainter } from './makerBase'
import { checkVector } from './skinInput'
import shader from './makerIrisBase.wgsl?raw'

export function createIrisPainter(device: GPUDevice) {
  const blend: GPUBlendComponent = { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }
  return createBasePainter<MakerIrisSource>(device, {
    label: 'iris',
    shader,
    kinds: ['iris'],
    maps: 2,
    uniformSize: 48,
    blend: { color: blend, alpha: blend },
    dimensions: () => [512, 512],
    parameters({ main, gradient, primary, secondary, offset, scale, blend }) {
      if (!main || !gradient?.srgb || primary.length !== 4 || secondary.length !== 4)
        throw new Error('Invalid Maker iris layers')
      const data = Float32Array.of(...primary, ...secondary, offset, scale, blend, 0)
      checkVector(data, 12, 'iris parameters')
      return { data, images: [main, gradient] }
    },
  })
}
