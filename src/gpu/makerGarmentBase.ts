import type { MakerGarmentSource } from '../scene/makerGarmentBase'
import { black, createBasePainter, white } from './makerBase'
import { checkVector } from './skinInput'
import shader from './makerGarmentBase.wgsl?raw'

const identity = [1, 1, 0, 0] as const

function parameters(source: MakerGarmentSource) {
  const { main, mask, dyes } = source
  if (!main?.image || dyes.length !== 3 || dyes.some((dye) => dye.scale.length !== 2))
    throw new Error('Invalid Maker garment base layers')
  const maps = [main, mask, ...dyes.map((dye) => dye.pattern)]
  if (maps.some((map) => map && (!map.image || map.scaleOffset.length !== 4)))
    throw new Error('Invalid Maker garment base maps')
  const vectors = [
    ...dyes.map((dye) => dye.color),
    ...dyes.map((dye) => dye.patternColor),
    [...dyes.map((dye) => dye.scale[0]), 0],
    [...dyes.map((dye) => dye.scale[1]), 0],
    ...maps.map((map) => map?.scaleOffset ?? identity),
  ]
  if (vectors.some((v) => v.length !== 4)) throw new Error('Invalid Maker garment base vector')
  const data = Float32Array.from(vectors.flat())
  checkVector(data, 52, 'garment base parameters')
  const images = [
    main.image,
    mask?.image ?? black,
    ...dyes.map((dye) => dye.pattern?.image ?? white),
  ]
  return { data, images }
}

export function createGarmentPainter(device: GPUDevice) {
  // The target is cleared before each draw. Alpha uses the same factors as RGB.
  const blend: GPUBlendComponent = { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }
  return createBasePainter<MakerGarmentSource>(device, {
    label: 'garment base',
    shader,
    kinds: ['garment'],
    maps: 5,
    uniformSize: 208,
    blend: { color: blend, alpha: blend },
    dimensions: ({ width, height }) => [width, height],
    parameters,
  })
}
