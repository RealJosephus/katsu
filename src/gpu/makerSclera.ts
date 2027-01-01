import type { MakerScleraSource } from '../scene/makerSclera'
import { createBasePainter } from './makerBase'
import { checkVector } from './skinInput'
import shader from './makerSclera.wgsl?raw'

export function createScleraPainter(device: GPUDevice) {
  return createBasePainter<MakerScleraSource>(device, {
    label: 'sclera',
    shader,
    kinds: ['sclera'],
    maps: 1,
    uniformSize: 32,
    // The target stays full size even for the solid eight-texel-wide source.
    dimensions: () => [512, 512],
    parameters({ main, primary, secondary }) {
      if (!main?.srgb || primary.length !== 4 || secondary.length !== 4)
        throw new Error('Invalid Maker sclera inputs')
      const data = Float32Array.of(...primary, ...secondary)
      checkVector(data, 8, 'sclera colors')
      return { data, images: [main] }
    },
  })
}
